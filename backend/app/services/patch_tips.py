"""Short AI tip for one patch change ("what does this mean for my games").

Input is the change exactly as the client parsed it from the official patch notes, plus
our own tier list numbers for the champion when we have them. Gemini writes one or two
sentences; without a key, over the daily cap or on any error the tip is built from rules
(the verdict and the numbers), and `source` says which one it is. Tips are cached per
change, so every player of the same patch gets the same tip without a new Gemini call.
"""

from __future__ import annotations

import hashlib
import json
from datetime import UTC, datetime

from redis.asyncio import Redis
from redis.exceptions import RedisError

from app.cache import keep, peek
from app.net import bump
from app.services.llm import LLM, LINE_SCHEMA, clean, short

TASK = (
    "Zadatak: igrač gleda jednu promjenu iz zvaničnih patch notes-a (polje change: stara vrijednost -> nova). "
    "Napiši kratak savjet: title do 40 znakova, text najviše dvije rečenice i do 220 znakova. Reci šta promjena "
    "znači u igri (jači/slabiji u čemu, kada ga birati ili kako ga kontrirati). Ako postoje polja stats "
    "(winrate, pick rate po ulozi iz našeg uzorka Challenger/Grandmaster mečeva), smiješ ih spomenuti. "
    "Ne izmišljaj brojeve koji nisu u podacima."
)

VERDICT_SR = {"buff": "jači", "nerf": "slabiji", "adjusted": "drugačiji (mješovite promjene)", "new": "nov"}
ROLE_SR = {"TOP": "Top", "JUNGLE": "Jungle", "MIDDLE": "Mid", "BOTTOM": "ADC", "UTILITY": "Support"}


def cache_key(body: dict) -> str:
    raw = json.dumps(body, sort_keys=True, ensure_ascii=False)
    return "meta:tip:" + hashlib.sha256(raw.encode()).hexdigest()


def rules_tip(body: dict, stats: list[dict]) -> dict:
    name = body["name"]
    tag = body["tag"]
    lines = body["changes"]
    first = next((c for c in lines if c.get("before") and c.get("after")), None)
    what = f"{first['attr']}: {first['before']} → {first['after']}" if first and first.get("attr") else None
    title = f"{name} je {VERDICT_SR.get(tag, 'promijenjen')}"
    parts = []
    if what:
        more = f" i još {len(lines) - 1} promjena" if len(lines) > 1 else ""
        parts.append(f"Glavna promjena: {what}{more}.")
    if stats:
        best = max(stats, key=lambda s: s["games"])
        parts.append(
            f"Na {ROLE_SR.get(best['role'], best['role'])} trenutno {best['win_rate'] * 100:.1f}% pobjeda "
            f"u {best['games']} high-elo mečeva (tier {best['tier']})."
        )
    elif tag == "buff":
        parts.append("Vrijedi ga probati ovaj patch ako ti odgovara stil.")
    elif tag == "nerf":
        parts.append("Očekuj manje snage u tom dijelu i prilagodi build ili izbor.")
    return {"title": short(title, 40), "text": short(" ".join(parts) or "Pogledaj detalje promjene.", 220)}


async def patch_tip(body: dict, stats: list[dict], *, redis: Redis, llm: LLM | None, daily_limit: int,
                    cache_days: int) -> dict:
    key = cache_key(body)
    cached = await peek(redis, key)
    if cached:
        return json.loads(cached)

    tip: dict | None = None
    if llm is not None:
        day = datetime.now(UTC).strftime("%Y%m%d")
        counter = f"meta:tip:count:{day}"
        try:
            used = await bump(redis, counter, 2 * 86400)
        except RedisError:  # the daily cap cannot be counted: no paid call, the rules answer
            used = daily_limit + 1
        if used <= daily_limit:
            data = {
                "game": body["game"],
                "patch": body["patch"],
                "name": clean(body["name"], 40),
                "kind": body["kind"],
                "verdict": body["tag"],
                "change": [{k: clean(v, 140) for k, v in c.items() if v} for c in body["changes"]],
                "stats": [{k: s[k] for k in ("role", "games", "win_rate", "pick_rate", "ban_rate", "tier")}
                          for s in stats],
            }
            out = await llm.generate_json(task=TASK, data=data, schema=LINE_SCHEMA)
            if isinstance(out, dict) and out.get("title") and out.get("text"):
                tip = {"title": short(out["title"], 40), "text": short(out["text"], 240), "source": "gemini"}
    if tip is None:
        tip = {**rules_tip(body, stats), "source": "rules"}
        # Rules tips are cheap: cache briefly so a later call can still get the Gemini one.
        await keep(redis, key, json.dumps(tip), 3600)
    else:
        await keep(redis, key, json.dumps(tip), cache_days * 86400)
    return tip
