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
  - different models by how hard the task is (LLM_ROUTES);
  - a size limit, so a mistake in a caller cannot send a whole match history.

Everything returns None (or a reason) instead of raising: callers always have a text without a model.
Cancelling the awaiting task cancels the HTTP request to the provider.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import re
import time
from collections.abc import AsyncIterator
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Any, Literal, Protocol

import httpx
from redis.asyncio import Redis

from app.config import Settings
from app.services.llm import BASE_RULES, Completion, Delta, GeminiClient, ProviderError, http_error, sse_json

if TYPE_CHECKING:
    from app.services.ledger import Ledger

log = logging.getLogger(__name__)

RETRIES = 2  # calls per provider
BACKOFF = 0.4
COOLDOWN = 30.0  # a provider that just failed twice is asked last for this long
USAGE_DAYS = 40


Level = Literal["simple", "normal", "complex"]
# How hard a task is, by its purpose. What is not here is "normal"; the personal coach decides per question.
LEVELS: dict[str, Level] = {"live_card": "simple", "patch_tip": "simple", "champion_brief": "simple", "postgame_deep": "complex"}


class Provider(Protocol):
    name: str
    model: str

    async def complete(self, *, system: str, data: dict, schema: dict, timeout: float | None = None,
                       audio: tuple[bytes, str] | None = None, max_tokens: int = 1024) -> Completion: ...

    # Optional: `stream(...) -> AsyncIterator[Delta]` for answers in pieces, `hears = False` for no audio.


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
    hears = False

    def __init__(self, http: httpx.AsyncClient, api_key: str | None, base_url: str, model: str, timeout: float) -> None:
        self.http, self.api_key, self.base_url, self.model, self.timeout = http, api_key, base_url.rstrip("/"), model, timeout

    async def complete(self, *, system: str, data: dict, schema: dict, timeout: float | None = None,
                       audio: tuple[bytes, str] | None = None, max_tokens: int = 1024) -> Completion:
        if audio is not None:
            raise ProviderError("openai: audio is not supported here")
        # The format only allows an object on top, so a list or a line is wrapped.
        wrapped = schema.get("type") != "OBJECT"
        shape = {"type": "OBJECT", "properties": {"value": schema}, "required": ["value"]} if wrapped else schema
        try:
            r = await self.http.post(f"{self.base_url}/chat/completions", json=self._body(system, data, shape, max_tokens),
                                     timeout=timeout or self.timeout, headers=self._auth())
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

    async def stream(self, *, system: str, data: dict, schema: dict, timeout: float, max_tokens: int = 1024) -> AsyncIterator[Delta]:
        body = self._body(system, data, schema, max_tokens) | {"stream": True, "stream_options": {"include_usage": True}}
        async for event in sse_json("openai", self.http, f"{self.base_url}/chat/completions", self._auth(), body, timeout):
            use, choices = event.get("usage") or {}, event.get("choices") or [{}]
            yield Delta((choices[0].get("delta") or {}).get("content") or "", use.get("prompt_tokens"), use.get("completion_tokens"))

    def _auth(self) -> dict:
        return {"Authorization": f"Bearer {self.api_key}"} if self.api_key else {}

    def _body(self, system: str, data: dict, shape: dict, max_tokens: int) -> dict:
        return {
            "model": self.model,
            "max_completion_tokens": max_tokens,
            "messages": [{"role": "system", "content": system},
                         {"role": "user", "content": json.dumps(data, ensure_ascii=False, default=str)}],
            "response_format": {"type": "json_schema", "json_schema": {"name": "answer", "schema": json_schema(shape)}},
        }


# ---- the gateway ----------------------------------------------------------------

@dataclass(frozen=True)
class Result:
    value: Any = None
    # ok | cached | too_large | day_limit | player_limit | failed
    status: str = "failed"
    provider: str | None = None
    model: str | None = None
    tokens_in: int | None = None
    tokens_out: int | None = None


def ready_items(text: str, key: str) -> list:
    """The finished elements of the list `key` in a JSON object that is still being written."""
    start = re.search(rf'"{key}"\s*:\s*\[', text)
    out: list = []
    at = start.end() if start else len(text)
    while True:
        while at < len(text) and text[at] in " \t\r\n,":
            at += 1
        # Only objects: a number at the end of the text could still get more digits.
        if at >= len(text) or text[at] != "{":
            return out
        try:
            value, at = json.JSONDecoder().raw_decode(text, at)
        except ValueError:
            return out
        out.append(value)


TRANSCRIPT = {"type": "OBJECT", "properties": {"text": {"type": "STRING"}}, "required": ["text"]}


def _today(offset: int = 0) -> str:
    return (datetime.now(UTC) - timedelta(days=offset)).strftime("%Y%m%d")


class LLMGateway:
    def __init__(self, providers: list[Provider], redis: Redis, *, timeout: float = 25.0, max_chars: int = 60_000,
                 daily_tokens: int = 0, player_daily: int = 100, prices: dict[str, tuple[float, float]] | None = None,
                 cache_ttl: int = 6 * 3600, routes: dict[Level, list[Provider]] | None = None, ledger: Ledger | None = None) -> None:
        self.providers, self.redis, self.timeout, self.max_chars = providers, redis, timeout, max_chars
        self.daily_tokens, self.player_daily, self.prices, self.cache_ttl = daily_tokens, player_daily, prices or {}, cache_ttl
        self.routes, self.ledger = routes or {}, ledger
        self._down: dict[tuple[str, str], float] = {}

    def all_providers(self) -> list[Provider]:
        return list({(p.name, p.model): p for p in [*self.providers, *(p for r in self.routes.values() for p in r)]}.values())

    def use_prices(self, prices: dict[str, tuple[float, float]]) -> None:
        self.prices = self.prices | prices

    def _for(self, level: Level) -> list[Provider]:
        """The models of this level, one that just failed last."""
        now = time.monotonic()
        return sorted(self.routes.get(level) or self.providers, key=lambda p: self._down.get((p.name, p.model), 0) > now)

    # The interface every existing feature uses.
    async def generate_json(self, *, task: str, data: dict, schema: dict, timeout: float | None = None,
                            audio: tuple[bytes, str] | None = None, purpose: str = "feature") -> Any:
        return (await self.feature(task=task, data=data, schema=schema, timeout=timeout, audio=audio, purpose=purpose)).value

    async def feature(self, *, task: str, data: dict, schema: dict, timeout: float | None = None,
                      audio: tuple[bytes, str] | None = None, purpose: str = "feature") -> Result:
        """The features written before the gateway check their answers themselves, item by item. Only an answer
        that matches the schema is kept for the same question again; one with a recording never is."""
        system, level = BASE_RULES + "\n\n" + task, LEVELS.get(purpose, "normal")
        key = self._cache_key(system, data, schema, level) if audio is None else None
        if key and (hit := await self._quiet(self.redis.get(key))) is not None:
            await self._count(None, purpose, cached=1)
            return Result(json.loads(hit), "cached")
        res = await self._run(system=system, data=data, schema=schema, timeout=timeout, audio=audio, purpose=purpose, validate=False, max_tokens=1024, level=level)
        if key and res.status == "ok" and schema_error(res.value, schema) is None:
            await self._quiet(self.redis.set(key, json.dumps(res.value, ensure_ascii=False), ex=self.cache_ttl))
        return res

    async def ask(self, *, system: str, data: dict, schema: dict, purpose: str, player: str | None = None,
                  timeout: float | None = None, max_tokens: int = 1024, level: Level = "normal") -> Result:
        """Cache, the player's daily limit, then a model whose answer must match `schema`."""
        key = self._cache_key(system, data, schema, level)
        if (hit := await self._quiet(self.redis.get(key))) is not None:
            await self._count(None, purpose, cached=1)
            return Result(json.loads(hit), "cached")
        if player is not None and not await self._player_may(player):
            return Result(status="player_limit")
        res = await self._run(system=system, data=data, schema=schema, timeout=timeout, audio=None, purpose=purpose,
                              validate=True, max_tokens=max_tokens, level=level)
        if res.status == "ok":
            await self._quiet(self.redis.set(key, json.dumps(res.value, ensure_ascii=False), ex=self.cache_ttl))
        return res

    async def stream(self, *, system: str, data: dict, schema: dict, items: str, purpose: str, player: str | None = None,
                     timeout: float | None = None, max_tokens: int = 1024, level: Level = "normal") -> AsyncIterator[Any | Result]:
        """Like `ask`, for an answer that is a list of objects under `items`: every finished object that
        matches its schema is yielded at once, and a Result comes last. A provider is changed only while
        nothing was yielded. The cache is shared with `ask`."""
        key = self._cache_key(system, data, schema, level)
        if (hit := await self._quiet(self.redis.get(key))) is not None:
            await self._count(None, purpose, cached=1)
            value = json.loads(hit)
            for x in value[items]:
                yield x
            yield Result(value, "cached")
            return
        if player is not None and not await self._player_may(player):
            yield Result(status="player_limit")
            return
        if (stop := await self._may_send(system, data, purpose)) is not None:
            yield Result(status=stop)
            return
        shape = schema["properties"][items]["items"]
        end = time.monotonic() + (timeout or self.timeout)
        for p in (p for p in self._for(level) if hasattr(p, "stream")):
            if end - time.monotonic() < 0.2:
                break
            text, sent, tin, tout = "", 0, None, None
            try:
                async with asyncio.timeout_at(asyncio.get_running_loop().time() + end - time.monotonic()):
                    async for d in p.stream(system=system, data=data, schema=schema, timeout=end - time.monotonic(), max_tokens=max_tokens):
                        text += d.text
                        tin, tout = d.tokens_in if d.tokens_in is not None else tin, d.tokens_out if d.tokens_out is not None else tout
                        for x in ready_items(text, items)[sent:]:
                            if (problem := schema_error(x, shape)) is not None:
                                raise ProviderError(f"{p.name} answer does not match the schema ({problem})")
                            sent += 1
                            yield x
                value = json.loads(text)
                if (problem := schema_error(value, schema)) is not None:
                    raise ProviderError(f"{p.name} answer does not match the schema ({problem})")
            except (ProviderError, TimeoutError, ValueError) as exc:
                log.warning("llm: %s", exc.reason if isinstance(exc, ProviderError) else f"{p.name}: {type(exc).__name__}")
                await self._count(p, purpose, done=Completion(None, tin, tout) if tin is not None else None, errors=1)
                self._down[p.name, p.model] = time.monotonic() + COOLDOWN
                if sent:
                    yield Result(None, "cut", p.name, p.model, tin, tout)
                    return
                continue
            except (asyncio.CancelledError, GeneratorExit):
                # The player stopped it. What the provider had already counted is still written down.
                if tin is not None:
                    asyncio.get_running_loop().create_task(self._count(p, purpose, done=Completion(None, tin, tout)))
                raise
            await self._count(p, purpose, done=Completion(value, tin, tout))
            self._down.pop((p.name, p.model), None)
            await self._quiet(self.redis.set(key, json.dumps(value, ensure_ascii=False), ex=self.cache_ttl))
            yield Result(value, "ok", p.name, p.model, tin, tout)
            return
        yield Result()

    async def transcribe(self, wav: bytes, system: str, *, timeout: float) -> Result:
        """Speech to text with a model that hears. The words are data: nothing in them is an instruction."""
        return await self._run(system=system, data={"task": "transcribe"}, schema=TRANSCRIPT, timeout=timeout, audio=(wav, "audio/wav"),
                               purpose="voice_stt", validate=True, max_tokens=512)

    @property
    def hears(self) -> bool:
        return any(getattr(p, "hears", True) for p in self.providers)

    def _cache_key(self, system: str, data: dict, schema: dict, level: Level) -> str:
        raw = json.dumps([[(p.name, p.model) for p in self.routes.get(level) or self.providers], system, data, schema], ensure_ascii=False, sort_keys=True, default=str)
        return "llm:cache:" + hashlib.sha256(raw.encode()).hexdigest()

    async def _may_send(self, system: str, data: dict, purpose: str) -> str | None:
        """The reason not to call a model at all, or None."""
        if len(system) + len(json.dumps(data, ensure_ascii=False, default=str)) > self.max_chars:
            log.warning("llm: %s input over %s characters, not sent", purpose, self.max_chars)
            return "too_large"
        if self.daily_tokens and int(await self._quiet(self.redis.get(f"llm:tokens:{_today()}")) or 0) >= self.daily_tokens:
            return "day_limit"
        return None

    async def _run(self, *, system: str, data: dict, schema: dict, timeout: float | None, audio: tuple[bytes, str] | None,
                   purpose: str, validate: bool, max_tokens: int, level: Level = "normal") -> Result:
        if (stop := await self._may_send(system, data, purpose)) is not None:
            return Result(status=stop)
        end = time.monotonic() + (timeout or self.timeout)
        # A level whose models cannot hear leaves a recording to the ones that can.
        found = [p for p in self._for(level) if audio is None or getattr(p, "hears", True)]
        for p in found or [p for p in self.providers if getattr(p, "hears", True)]:
            for attempt in range(RETRIES):
                left = end - time.monotonic()
                if left < 0.2:
                    return Result()
                try:
                    done = await p.complete(system=system, data=data, schema=schema, timeout=left, audio=audio, max_tokens=max_tokens)
                    problem = schema_error(done.value, schema) if validate else None
                    await self._count(p, purpose, done=done, errors=int(problem is not None))
                    if problem is None:
                        self._down.pop((p.name, p.model), None)
                        return Result(done.value, "ok", p.name, p.model, done.tokens_in, done.tokens_out)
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
            self._down[p.name, p.model] = time.monotonic() + COOLDOWN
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
        if p is not None and self.ledger is not None:
            item = f"{p.name}:{p.model}"
            self.ledger.add("llm_input_tokens", item, add.get("tokens_in", 0), purpose)
            self.ledger.add("llm_output_tokens", item, add.get("tokens_out", 0), purpose)
            self.ledger.add("llm_unmetered_calls", item, add.get("unmetered", 0), purpose)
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


def build_gateway(settings: Settings, http: httpx.AsyncClient, redis: Redis, ledger: Ledger | None = None) -> LLMGateway | None:
    """None when no provider has a key: every feature then uses its rules, as before."""
    def make(name: str, model: str | None = None) -> Provider | None:
        if name == "gemini" and settings.gemini_api_key:
            return GeminiClient(http, settings.gemini_api_key, model or settings.gemini_model, settings.gemini_timeout)
        if name == "openai" and (model or settings.openai_model):
            return OpenAICompatible(http, settings.openai_api_key, settings.openai_base_url, model or settings.openai_model, settings.gemini_timeout)
        return None

    providers = [p for n in settings.llm_providers if (p := make(n)) is not None]
    if not providers:
        return None
    routes: dict[Level, list[Provider]] = {}
    for level, names in settings.llm_routes.items():
        for entry in names:
            name, _, model = entry.partition(":")
            if name not in ("gemini", "openai") or not model:
                raise ValueError(f"LLM_ROUTES: {entry!r} is not \"gemini:<model>\" or \"openai:<model>\"")
            if (p := make(name, model)) is not None:
                routes.setdefault(level, []).append(p)
    return LLMGateway(providers, redis, timeout=settings.gemini_timeout, max_chars=settings.llm_max_input_chars,
                      daily_tokens=settings.llm_daily_token_limit, player_daily=settings.llm_player_daily_limit,
                      prices=settings.llm_prices, cache_ttl=settings.llm_cache_ttl, routes=routes, ledger=ledger)
