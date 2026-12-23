"""Game data releases: taking them in, publishing, rolling back (docs/PATCH_UPDATE_SYSTEM.md).

The update job (scripts/gamedata/pipeline.mjs) builds and checks a pack and hands it in. Nothing it sends
is out until a person publishes it here. Content is written once: a correction is a new revision.
"""

import base64
import binascii
import hashlib
import json
import logging
import re
import zlib
from datetime import UTC, datetime, timedelta

from redis.asyncio import Redis
from sqlalchemy import func, select, text, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import undefer

from app.models import DivisionPick, GameDataEvent, GameDataRelease, MetaGame
from app.riot import DataDragon

log = logging.getLogger(__name__)

MAX_PACK = 4 * 1024 * 1024  # unpacked; the app refuses more than 2 MB per file
MAX_REPORT = 4 * 1024 * 1024
#: Packs that were never out are dropped after this time; their reports stay.
KEEP_UNPUBLISHED = timedelta(days=60)
LINE = re.compile(r"^(lol|tft-\d{1,3})$")
PATCH = re.compile(r"^\d{1,3}\.\d{1,3}$")
MECHANIC = re.compile(r"^(champion|item|rune|unit|trait):[A-Za-z0-9_:]{1,80}$")
STEPS = ("sources", "versions", "download", "schema", "compare", "mechanics", "invalidate", "tests", "models", "report", "review", "publish")
OUT = ("published", "superseded", "withdrawn")  # was out at some time


class GameDataError(Exception):
    def __init__(self, code: str, detail: str = "", status: int = 422) -> None:
        super().__init__(detail or code)
        self.code, self.detail, self.status = code, detail, status


def patch_key(patch: str) -> tuple[int, int]:
    major, minor = patch.split(".")
    return int(major), int(minor)


def unpack(pack_gz: str) -> tuple[bytes, bytes]:
    """The gzip bytes and the text inside. A small file that unpacks to a huge one is refused."""
    try:
        raw = base64.b64decode(pack_gz, validate=True)
        d = zlib.decompressobj(wbits=31)
        body = d.decompress(raw, MAX_PACK + 1)
    except (binascii.Error, ValueError, zlib.error) as exc:
        raise GameDataError("bad_pack", "not a gzip file") from exc
    if len(body) > MAX_PACK:
        raise GameDataError("bad_pack", "too large", 413)
    if not d.eof or d.unused_data:
        raise GameDataError("bad_pack", "cut off or with something after the end")
    return raw, body


def check_report(report: dict, pack: dict) -> bool:
    """Whether the release is ready for review. The report has to describe exactly this pack, and it is
    read again here instead of believing its own "ready"."""
    kind = pack.get("kind")
    tft_set = (pack.get("set") or {}).get("set") if kind == "tft" else None
    line = "lol" if kind == "lol" else f"tft-{tft_set}"
    if kind not in ("lol", "tft") or not LINE.match(line):
        raise GameDataError("bad_pack", "unknown game")
    if not isinstance(pack.get("patch"), str) or not PATCH.match(pack["patch"]):
        raise GameDataError("bad_pack", "no patch")
    if pack.get("version") != (pack["patch"] if kind == "lol" else f"{tft_set}-{pack['patch']}"):
        raise GameDataError("bad_pack", "the version does not belong to the patch")
    same = {"game": kind, "line": line, "version": pack["version"], "patch": pack["patch"], "tftSet": tft_set, "build": pack.get("build")}
    for key, value in same.items():
        if report.get(key) != value:
            raise GameDataError("bad_report", f"{key} is not the one of the pack")
    steps = {s.get("id"): s.get("status") for s in report.get("steps", []) if isinstance(s, dict)}
    if tuple(steps) != STEPS:
        raise GameDataError("bad_report", "the steps are not complete")
    checks, code = report.get("checks"), report.get("codeTests") or {}
    if not isinstance(checks, list) or not checks or not isinstance(report.get("pending"), list) or not isinstance(report.get("entries"), list):
        raise GameDataError("bad_report", "a section is missing")
    return bool(
        report.get("ready") is True
        and all(isinstance(c, dict) and c.get("status") in ("pass", "warn") for c in checks)
        and isinstance(code.get("passed"), int) and code["passed"] > 0 and code.get("failed") == 0
        and all(steps[s] == "done" for s in STEPS[:10])
    )


def open_points(report: dict, approved: dict | None = None, disabled: list | None = None) -> list[dict]:
    """What is new and has to be looked at. A mechanic a person has read or switched off is settled."""
    settled = set(disabled or []) | {m["id"] for m in report.get("mechanics", []) if (approved or {}).get(m["id"]) == m.get("fingerprint") and m.get("fingerprint")}
    return [p for p in report.get("pending", []) if not p.get("known") and p.get("id") not in settled]


async def _lock(s: AsyncSession) -> None:
    await s.execute(text("SELECT pg_advisory_xact_lock(816240)"))


def _event(s: AsyncSession, actor: str, action: str, r: GameDataRelease | None = None, line: str | None = None, **detail) -> None:
    s.add(GameDataEvent(actor=actor, action=action, line=r.line if r else line, release_id=r.id if r else None, detail=detail))


async def take_in(s: AsyncSession, *, sha256: str, ddragon: str, report: dict, pack_gz: str) -> GameDataRelease:
    raw, body = unpack(pack_gz)
    if hashlib.sha256(body).hexdigest() != sha256:
        raise GameDataError("bad_pack", "the checksum does not match")
    if len(json.dumps(report)) > MAX_REPORT:
        raise GameDataError("bad_report", "too large", 413)
    try:
        pack = json.loads(body)
    except ValueError as exc:
        raise GameDataError("bad_pack", "not JSON") from exc
    if not isinstance(pack, dict) or not isinstance(pack.get("format"), int):
        raise GameDataError("bad_pack", "no format")
    ready = check_report(report, pack)
    await _lock(s)
    line, version = report["line"], report["version"]
    old = (await s.scalars(select(GameDataRelease).where(GameDataRelease.line == line, GameDataRelease.version == version).order_by(GameDataRelease.revision))).all()
    for r in old:
        # The same data again: a failed one may be tried again after the code is corrected, a rejected one stays rejected.
        if r.sha256 == sha256 and r.status != "failed" and r.status != "replaced":
            return r
    for r in old:
        if r.status in ("ready", "failed"):
            r.status = "replaced"
    last = await s.scalar(select(GameDataRelease).where(GameDataRelease.line == line, GameDataRelease.status == "published").order_by(GameDataRelease.published_at.desc()).limit(1))
    r = GameDataRelease(
        game=report["game"], line=line, version=version, patch=report["patch"], tft_set=report["tftSet"], revision=(old[-1].revision if old else 0) + 1,
        build=str(report["build"])[:200], ddragon=ddragon, format=pack["format"], live=report["game"] == "lol" or pack.get("live") is True, sha256=sha256, size=len(body), pack=raw, report=report,
        status="ready" if ready else "failed",
        # Decisions of a person stay: an accepted fingerprint only counts while the description is the same.
        approved=dict(last.approved) if last else {}, disabled=list(last.disabled) if last else [],
    )
    s.add(r)
    await s.execute(update(GameDataRelease).where(GameDataRelease.status.in_(("failed", "rejected", "replaced")), GameDataRelease.published_at.is_(None), GameDataRelease.created_at < datetime.now(UTC) - KEEP_UNPUBLISHED).values(pack=None).execution_options(synchronize_session=False))
    await s.flush()
    _event(s, "worker", "handed_in", r, version=version, revision=r.revision, status=r.status)
    await s.commit()
    return r


async def _get(s: AsyncSession, release_id: int, *, pack: bool = False) -> GameDataRelease:
    r = await s.get(GameDataRelease, release_id, options=[undefer(GameDataRelease.report), *([undefer(GameDataRelease.pack)] if pack else [])], populate_existing=True)
    if r is None:
        raise GameDataError("not_found", status=404)
    return r


async def _put_out(s: AsyncSession, r: GameDataRelease) -> None:
    """Marks a release as the one that is out for its version. Its content is read and checked again first."""
    if r.pack is None:
        raise GameDataError("no_content", "the content of this release was cleaned up", 409)
    if hashlib.sha256(zlib.decompress(r.pack, wbits=31)).hexdigest() != r.sha256:
        raise GameDataError("damaged", "the stored content does not match its checksum", 409)
    for o in await s.scalars(select(GameDataRelease).where(GameDataRelease.line == r.line, GameDataRelease.version == r.version, GameDataRelease.status == "published", GameDataRelease.id != r.id)):
        o.status = "superseded"
    await s.flush()  # before the unique index sees the new one
    r.status, r.published_at = "published", datetime.now(UTC)


async def publish(s: AsyncSession, release_id: int, *, sha256: str, acknowledged: int, note: str | None) -> GameDataRelease:
    await _lock(s)
    r = await _get(s, release_id, pack=True)
    if r.status == "published":
        return r
    if r.status not in ("ready", "superseded", "withdrawn"):
        raise GameDataError("not_ready", f"status {r.status}", 409)
    if r.sha256 != sha256:
        raise GameDataError("changed", "this is not the release that was reviewed", 409)
    if not check_report(r.report, json.loads(zlib.decompress(r.pack, wbits=31)) if r.pack else {}):
        raise GameDataError("not_ready", "a test failed", 409)
    points = open_points(r.report, r.approved, r.disabled)
    if acknowledged != len(points):
        raise GameDataError("not_acknowledged", f"{len(points)} open points", 409)
    await _put_out(s, r)
    r.note = note
    _event(s, "admin", "published", r, version=r.version, revision=r.revision, acknowledged=len(points), note=note)
    await s.commit()
    return r


async def roll_back(s: AsyncSession, line: str, to: int | None, note: str | None) -> GameDataRelease | None:
    """Takes back everything newer than `to` and puts `to` out again. None = the data inside the app."""
    await _lock(s)
    target = await _get(s, to, pack=True) if to is not None else None
    if target is not None and (target.line != line or target.status not in OUT):
        raise GameDataError("not_a_target", "only a release that was out before", 409)
    taken = []
    for r in await s.scalars(select(GameDataRelease).where(GameDataRelease.line == line, GameDataRelease.status.in_(("published", "superseded")))):
        if target is None or patch_key(r.patch) > patch_key(target.patch) or (r.version == target.version and r.revision > target.revision):
            r.status = "withdrawn"
            taken.append(f"{r.version} r{r.revision}")
    await s.flush()
    if target is not None and target.status != "published":
        await _put_out(s, target)
    if not taken and target is not None and target.status == "published":
        log.info("gamedata: %s is already on %s r%s", line, target.version, target.revision)
    _event(s, "admin", "rolled_back", target, line=line, to=f"{target.version} r{target.revision}" if target else "app", taken_back=taken, note=note)
    await s.commit()
    return target


async def reject(s: AsyncSession, release_id: int, note: str | None) -> GameDataRelease:
    await _lock(s)
    r = await _get(s, release_id)
    if r.status not in ("ready", "failed"):
        raise GameDataError("not_open", f"status {r.status}", 409)
    r.status, r.note = "rejected", note
    _event(s, "admin", "rejected", r, version=r.version, revision=r.revision, note=note)
    await s.commit()
    return r


async def review_mechanic(s: AsyncSession, release_id: int, mechanic: str, action: str) -> GameDataRelease:
    """approve: the new description was read and the rule in the app still fits it. disable: switched off
    for everybody at the next check of the app. clear: back to what the app decides by itself."""
    if not MECHANIC.match(mechanic):
        raise GameDataError("unknown_mechanic")
    await _lock(s)
    r = await _get(s, release_id)
    if r.status not in ("ready", "published"):
        raise GameDataError("not_open", f"status {r.status}", 409)
    approved, disabled = dict(r.approved), [m for m in r.disabled if m != mechanic]
    approved.pop(mechanic, None)
    if action == "approve":
        known = next((m for m in r.report.get("mechanics", []) if m.get("id") == mechanic), None)
        if not known or not known.get("fingerprint"):
            raise GameDataError("unknown_mechanic", "nothing to approve in this release", 409)
        approved[mechanic] = known["fingerprint"]
    elif action == "disable":
        disabled.append(mechanic)
    r.approved, r.disabled = approved, sorted(disabled)
    _event(s, "admin", f"mechanic_{action}", r, mechanic=mechanic)
    await s.commit()
    return r


def brief(r: GameDataRelease) -> dict:
    return {"id": r.id, "game": r.game, "line": r.line, "version": r.version, "patch": r.patch, "tft_set": r.tft_set, "revision": r.revision, "build": r.build, "ddragon": r.ddragon, "format": r.format, "live": r.live,
            "sha256": r.sha256, "size": r.size, "status": r.status, "approved": r.approved, "disabled": r.disabled, "note": r.note, "created_at": r.created_at.isoformat(), "published_at": r.published_at.isoformat() if r.published_at else None}


async def releases(s: AsyncSession, limit: int = 200) -> list[GameDataRelease]:
    return list(await s.scalars(select(GameDataRelease).order_by(GameDataRelease.id.desc()).limit(limit)))


async def manifest(s: AsyncSession) -> dict:
    """What the app may use: the published revision of every version, old patches included, so a match
    from an earlier patch keeps its own definitions."""
    was_out = list(await s.scalars(select(GameDataRelease).where(GameDataRelease.published_at.is_not(None))))
    # Only the tags of corrections: a whole report is large, and this is read again every minute.
    fixes = await s.execute(select(GameDataRelease.line, GameDataRelease.version, GameDataRelease.report["tags"]).where(
        GameDataRelease.published_at.is_not(None), GameDataRelease.report["correction"].as_boolean().is_(True)))
    corrected: dict[tuple[str, str], set[str]] = {}
    for line, version, tags in fixes:
        corrected.setdefault((line, version), set()).update(t for t in tags or [] if isinstance(t, str))
    out = [
        {"sha256": r.sha256, "game": r.game, "line": r.line, "version": r.version, "patch": r.patch, "tftSet": r.tft_set, "revision": r.revision, "format": r.format, "size": r.size, "live": r.live,
         "approved": r.approved, "disabled": r.disabled, "corrected": sorted(corrected.get((r.line, r.version), ()))[:2000]}
        for r in was_out if r.status == "published"
    ]
    return {"v": 1, "releases": sorted(out, key=lambda x: (x["line"], patch_key(x["patch"])), reverse=True)}


async def clear_caches(redis: Redis) -> int:
    """Answers that depend on "the newest patch". What is stored per patch stays."""
    keys = [k async for k in redis.scan_iter(match="meta:*:latest", count=500)]
    return int(await redis.delete(DataDragon.KEY, *keys))


async def statistics(s: AsyncSession, patch: str, minimum: int) -> list[dict]:
    """The models that learn from sampled matches: they need matches of the patch before they mean anything."""
    ranked = await s.scalar(select(func.count()).select_from(MetaGame).where(MetaGame.patch == patch)) or 0
    division = await s.scalar(select(func.count(func.distinct(DivisionPick.match_id))).where(DivisionPick.patch == patch)) or 0
    return [
        {"id": i, "name": name, "status": "compatible" if n >= minimum else "partial" if n else "outdated", "detail": f"{n} sampled matches of patch {patch}, {minimum} needed"}
        for i, name, n in (("tier_list", "Tier list and builds", ranked), ("division", "Comparison with the division", division))
    ]
