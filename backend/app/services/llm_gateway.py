"""One door to every language model.

The rest of the server keeps calling `generate_json(task=, data=, schema=)` as before; new code uses
`ask(...)`, which adds a per-player limit, a cache and schema validation. Behind the door:

  - providers in a configured order (LLM_PROVIDERS): Gemini, and any server that speaks the OpenAI
    chat-completions format. When one fails, the next one is asked;
  - one deadline for the whole call: retries and the second provider share it, so an in-game line that
    must arrive in 2.5 s is never late because of a retry;
  - tokens and cost per day, provider and purpose in Redis (GET /api/v1/admin/llm/usage). The cost is
    only known for models with a price in LLM_PRICES; it is never estimated from another model;
  - a daily token ceiling (LLM_DAILY_TOKEN_LIMIT). Above it every feature uses its rule-based text;
  - a size limit, so a mistake in a caller cannot send a whole match history.

Everything returns None (or a reason) instead of raising: callers always have a text without a model.
Cancelling the awaiting task cancels the HTTP request to the provider.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import time
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Protocol

import httpx
from redis.asyncio import Redis

from app.config import Settings
from app.services.llm import BASE_RULES, Completion, GeminiClient, ProviderError, http_error

log = logging.getLogger(__name__)

RETRIES = 2  # calls per provider
BACKOFF = 0.4
COOLDOWN = 30.0  # a provider that just failed twice is asked last for this long
USAGE_DAYS = 40


class Provider(Protocol):
    name: str
    model: str

    async def complete(self, *, system: str, data: dict, schema: dict, timeout: float | None = None,
                       audio: tuple[bytes, str] | None = None, max_tokens: int = 1024) -> Completion: ...


# ---- schemas ----------------------------------------------------------------
# Callers describe answers in Gemini's schema format. The same description is checked here and turned
# into JSON Schema for the other providers.

_TYPES = {"OBJECT": dict, "ARRAY": list, "STRING": str, "BOOLEAN": bool}


def schema_error(value: Any, schema: dict, at: str = "$") -> str | None:
    """The first place where `value` does not match, or None."""
    kind = schema.get("type")
    if value is None and schema.get("nullable"):
        return None
    if kind in ("NUMBER", "INTEGER"):
        ok = isinstance(value, (int, float)) and not isinstance(value, bool) and (kind == "NUMBER" or value == int(value))
    else:
        ok = kind is None or isinstance(value, _TYPES[kind])
    if not ok:
        return f"{at}: not {kind}"
    if "enum" in schema and value not in schema["enum"]:
        return f"{at}: not an allowed value"
    if kind == "OBJECT":
        props = schema.get("properties", {})
        missing = [k for k in schema.get("required", []) if k not in value]
        if missing:
            return f"{at}: {missing[0]} is missing"
        extra = [k for k in value if props and k not in props]
        if extra:
            return f"{at}: unexpected field"
        return next((e for k, v in value.items() if k in props and (e := schema_error(v, props[k], f"{at}.{k}"))), None)
    if kind == "ARRAY":
        if len(value) < schema.get("minItems", 0) or len(value) > schema.get("maxItems", len(value)):
            return f"{at}: wrong number of items"
        return next((e for i, v in enumerate(value) if (e := schema_error(v, schema.get("items", {}), f"{at}[{i}]"))), None)
    return None


def json_schema(schema: dict) -> dict:
    kind = schema.get("type", "").lower()
    out: dict[str, Any] = {"type": [kind, "null"] if schema.get("nullable") else kind}
    if "enum" in schema:
        out["enum"] = schema["enum"]
    if kind == "object":
        out |= {"properties": {k: json_schema(v) for k, v in schema.get("properties", {}).items()},
                "required": schema.get("required", []), "additionalProperties": False}
    if kind == "array":
        out["items"] = json_schema(schema["items"])
        out |= {k: schema[k] for k in ("minItems", "maxItems") if k in schema}
    return out


# ---- a second provider --------------------------------------------------------

class OpenAICompatible:
    """Any server with POST {base_url}/chat/completions and JSON-schema answers, hosted or local."""

    name = "openai"

    def __init__(self, http: httpx.AsyncClient, api_key: str | None, base_url: str, model: str, timeout: float) -> None:
        self.http, self.api_key, self.base_url, self.model, self.timeout = http, api_key, base_url.rstrip("/"), model, timeout

    async def complete(self, *, system: str, data: dict, schema: dict, timeout: float | None = None,
                       audio: tuple[bytes, str] | None = None, max_tokens: int = 1024) -> Completion:
        if audio is not None:
            raise ProviderError("openai: audio is not supported here")
        # The format only allows an object on top, so a list or a line is wrapped.
        wrapped = schema.get("type") != "OBJECT"
        shape = {"type": "OBJECT", "properties": {"value": schema}, "required": ["value"]} if wrapped else schema
        body = {
            "model": self.model,
            "max_completion_tokens": max_tokens,
            "messages": [{"role": "system", "content": system},
                         {"role": "user", "content": json.dumps(data, ensure_ascii=False, default=str)}],
            "response_format": {"type": "json_schema", "json_schema": {"name": "answer", "schema": json_schema(shape)}},
        }
        try:
            r = await self.http.post(f"{self.base_url}/chat/completions", json=body, timeout=timeout or self.timeout,
                                     headers={"Authorization": f"Bearer {self.api_key}"} if self.api_key else {})
        except httpx.HTTPError as exc:
            raise ProviderError(f"openai: request failed: {type(exc).__name__}", retry=True) from None
        if r.status_code != 200:
            raise http_error("openai", r)
        try:
            reply = r.json()
            value = json.loads(reply["choices"][0]["message"]["content"])
            value = value["value"] if wrapped else value
        except (KeyError, IndexError, TypeError, ValueError, AttributeError):
            raise ProviderError("openai: unexpected response shape", retry=True) from None
        use = reply.get("usage") or {}
        return Completion(value, use.get("prompt_tokens"), use.get("completion_tokens"))


# ---- the gateway ----------------------------------------------------------------

@dataclass(frozen=True)
class Result:
    value: Any = None
    # ok | cached | too_large | day_limit | player_limit | failed
    status: str = "failed"
    provider: str | None = None


def _today(offset: int = 0) -> str:
    return (datetime.now(UTC) - timedelta(days=offset)).strftime("%Y%m%d")


class LLMGateway:
    def __init__(self, providers: list[Provider], redis: Redis, *, timeout: float = 25.0, max_chars: int = 60_000,
                 daily_tokens: int = 0, player_daily: int = 100, prices: dict[str, tuple[float, float]] | None = None,
                 cache_ttl: int = 6 * 3600) -> None:
        self.providers, self.redis, self.timeout, self.max_chars = providers, redis, timeout, max_chars
        self.daily_tokens, self.player_daily, self.prices, self.cache_ttl = daily_tokens, player_daily, prices or {}, cache_ttl
        self._down: dict[str, float] = {}

    # The interface every existing feature uses.
    async def generate_json(self, *, task: str, data: dict, schema: dict, timeout: float | None = None,
                            audio: tuple[bytes, str] | None = None) -> Any:
        """The features written before the gateway check their answers themselves, item by item."""
        res = await self._run(system=BASE_RULES + "\n\n" + task, data=data, schema=schema, timeout=timeout, audio=audio,
                              purpose="feature", validate=False, max_tokens=1024)
        return res.value

    async def ask(self, *, system: str, data: dict, schema: dict, purpose: str, player: str | None = None,
                  timeout: float | None = None, max_tokens: int = 1024) -> Result:
        """Cache, the player's daily limit, then a model whose answer must match `schema`."""
        raw = json.dumps([[(p.name, p.model) for p in self.providers], system, data, schema], ensure_ascii=False, sort_keys=True, default=str)
        key = "llm:cache:" + hashlib.sha256(raw.encode()).hexdigest()
        if (hit := await self._quiet(self.redis.get(key))) is not None:
            await self._count(None, purpose, cached=1)
            return Result(json.loads(hit), "cached")
        if player is not None and not await self._player_may(player):
            return Result(status="player_limit")
        res = await self._run(system=system, data=data, schema=schema, timeout=timeout, audio=None, purpose=purpose,
                              validate=True, max_tokens=max_tokens)
        if res.status == "ok":
            await self._quiet(self.redis.set(key, json.dumps(res.value, ensure_ascii=False), ex=self.cache_ttl))
        return res

    async def _run(self, *, system: str, data: dict, schema: dict, timeout: float | None, audio: tuple[bytes, str] | None,
                   purpose: str, validate: bool, max_tokens: int) -> Result:
        if len(system) + len(json.dumps(data, ensure_ascii=False, default=str)) > self.max_chars:
            log.warning("llm: %s input over %s characters, not sent", purpose, self.max_chars)
            return Result(status="too_large")
        if self.daily_tokens and int(await self._quiet(self.redis.get(f"llm:tokens:{_today()}")) or 0) >= self.daily_tokens:
            return Result(status="day_limit")
        end = time.monotonic() + (timeout or self.timeout)
        now = time.monotonic()
        for p in sorted(self.providers, key=lambda x: self._down.get(x.name, 0) > now):
            for attempt in range(RETRIES):
                left = end - time.monotonic()
                if left < 0.2:
                    return Result()
                try:
                    done = await p.complete(system=system, data=data, schema=schema, timeout=left, audio=audio, max_tokens=max_tokens)
                    problem = schema_error(done.value, schema) if validate else None
                    await self._count(p, purpose, done=done, errors=int(problem is not None))
                    if problem is None:
                        self._down.pop(p.name, None)
                        return Result(done.value, "ok", p.name)
                    log.warning("llm: %s answer does not match the schema (%s)", p.name, problem)
                    exc = ProviderError("schema", retry=True)
                except ProviderError as failed:
                    exc = failed
                    log.warning("llm: %s", exc.reason)
                    await self._count(p, purpose, errors=1)
                if not exc.retry or attempt == RETRIES - 1:
                    break
                wait = exc.retry_after if exc.retry_after is not None else BACKOFF * 2 ** attempt
                if wait >= end - time.monotonic():
                    break
                await asyncio.sleep(wait)
            self._down[p.name] = time.monotonic() + COOLDOWN
        return Result()

    async def _player_may(self, player: str) -> bool:
        key = f"llm:player:{player}"
        used = await self._quiet(self.redis.incr(key))
        if used == 1:
            await self._quiet(self.redis.expire(key, 86_400))
        # Without Redis there is no count: the server's own ceiling is gone too, so nothing is sent.
        return used is not None and used <= self.player_daily

    async def _count(self, p: Provider | None, purpose: str, *, done: Completion | None = None, errors: int = 0, cached: int = 0) -> None:
        name = f"{p.name}|{p.model}" if p else "cache|"
        add = {"calls": int(p is not None), "errors": errors, "cached": cached}
        if done is not None:
            tin, tout = done.tokens_in, done.tokens_out
            if tin is None or tout is None:
                add["unmetered"] = 1
            add |= {"tokens_in": tin or 0, "tokens_out": tout or 0}
            price = self.prices.get(p.model) if p else None
            if price and tin is not None and tout is not None:
                # Price is USD per million tokens, so this is in millionths of a dollar.
                add["cost_micro"] = round(tin * price[0] + tout * price[1])
        async def write() -> None:
            day, key = f"llm:tokens:{_today()}", f"llm:usage:{_today()}"
            async with self.redis.pipeline(transaction=False) as pipe:
                for k, n in add.items():
                    if n:
                        pipe.hincrby(key, f"{name}|{purpose}|{k}", n)
                pipe.expire(key, USAGE_DAYS * 86_400)
                if n := add.get("tokens_in", 0) + add.get("tokens_out", 0):
                    pipe.incrby(day, n)
                    pipe.expire(day, 2 * 86_400)
                await pipe.execute()
        await self._quiet(write())

    @staticmethod
    async def _quiet(call) -> Any:
        """Redis trouble must not cost the player an answer."""
        try:
            return await call
        except Exception as exc:  # noqa: BLE001
            log.warning("llm: redis: %s", type(exc).__name__)
            return None

    async def usage(self, days: int) -> list[dict]:
        """One row per day, model and purpose. `cost_usd` is null for a model without a price."""
        rows = []
        for i in range(days):
            day, found = _today(i), {}
            for field, n in (await self.redis.hgetall(f"llm:usage:{day}")).items():
                provider, model, purpose, what = field.split("|")
                found.setdefault((provider, model, purpose), {})[what] = int(n)
            for (provider, model, purpose), v in sorted(found.items()):
                rows.append({"day": day, "provider": provider, "model": model or None, "purpose": purpose,
                             **{k: v.get(k, 0) for k in ("calls", "errors", "cached", "tokens_in", "tokens_out", "unmetered")},
                             "cost_usd": v.get("cost_micro", 0) / 1e6 if model in self.prices else None})
        return rows


def build_gateway(settings: Settings, http: httpx.AsyncClient, redis: Redis) -> LLMGateway | None:
    """None when no provider has a key: every feature then uses its rules, as before."""
    made: dict[str, Provider] = {}
    if settings.gemini_api_key:
        made["gemini"] = GeminiClient(http, settings.gemini_api_key, settings.gemini_model, settings.gemini_timeout)
    if settings.openai_model:
        made["openai"] = OpenAICompatible(http, settings.openai_api_key, settings.openai_base_url, settings.openai_model, settings.gemini_timeout)
    providers = [made[n] for n in settings.llm_providers if n in made]
    if not providers:
        return None
    return LLMGateway(providers, redis, timeout=settings.gemini_timeout, max_chars=settings.llm_max_input_chars,
                      daily_tokens=settings.llm_daily_token_limit, player_daily=settings.llm_player_daily_limit,
                      prices=settings.llm_prices, cache_ttl=settings.llm_cache_ttl)
