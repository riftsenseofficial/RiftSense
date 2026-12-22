"""Apply a reviewed set of text corrections to the LoL Coach v1 data.

    python scripts/apply_lol_coach_corrections.py scripts/corrections/lol_coach_v1_2026-12-18.json [--dry-run]

Every change names its target (a lesson or a drill, BCS or English, one field) with the exact text it
replaces ("before") and the reviewed text ("after"):
  - current text == after   -> already applied, nothing to do (running the set twice is a no-op)
  - current text == before  -> replaced
  - anything else           -> conflict: reported, and NOTHING from the whole set is written
A corrected BCS lesson gets a new content hash (the importer's own content_hash) and the set's
record_version. Its English translation's source_hash is moved to the new hash only when the same set
also reviews that lesson's English text, so a BCS fix never silently marks an unreviewed translation
as current. Re-importing the original package afterwards reports the corrected lessons as conflicts
and keeps the corrected text (see import_lol_coach.py).
Exit code: 0 = ok, 1 = invalid correction file, 2 = conflicts (nothing written).
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from scripts.import_lol_coach import DATA, content_hash, write_json  # noqa: E402

LESSON_FIELDS = {"tema", "signal", "savjet", "izuzetak", "vjezba", "mjera"}
DRILL_FIELDS = {"question", "choices", "feedback", "follow_up"}


def _get(obj: dict, field: str):
    name, _, idx = field.partition(".")
    val = obj[name]
    return val[int(idx)] if idx else val


def _set(obj: dict, field: str, value: str) -> None:
    name, _, idx = field.partition(".")
    if idx:
        obj[name][int(idx)] = value
    else:
        obj[name] = value


def _drill_sr(coach: dict, drill_id: str) -> dict:
    for pair in coach["training_pairs"]:
        for sc in pair["scenarios"]:
            if sc["id"] == drill_id:
                return sc
    raise KeyError(drill_id)


def validate(spec: dict) -> list[str]:
    errors = []
    for i, ch in enumerate(spec.get("changes", [])):
        where = f"changes[{i}] {ch.get('id')}"
        if ch.get("kind") not in ("lesson", "drill") or ch.get("language") not in ("sr", "en"):
            errors.append(f"{where}: kind/language")
            continue
        allowed = LESSON_FIELDS if ch["kind"] == "lesson" else DRILL_FIELDS
        if ch.get("field", "").partition(".")[0] not in allowed:
            errors.append(f"{where}: field {ch.get('field')}")
        if not isinstance(ch.get("before"), str) or not isinstance(ch.get("after"), str) or not ch["after"].strip():
            errors.append(f"{where}: before/after")
    if not spec.get("changes"):
        errors.append("no changes")
    if not spec.get("record_version"):
        errors.append("record_version missing")
    return errors


def apply(spec: dict, data_dir: Path) -> tuple[dict, dict[str, object]]:
    """Returns (report, files to write). Files are empty when there is any conflict."""
    lessons = json.loads((data_dir / "lessons.json").read_text(encoding="utf-8"))
    i18n = json.loads((data_dir / "i18n.en.json").read_text(encoding="utf-8"))
    coach = json.loads((data_dir / "coach.json").read_text(encoding="utf-8"))
    records = {r["lesson"]["id"]: r for r in lessons["records"]}
    report: dict = {"applied": [], "already": [], "conflicts": [], "missing": [], "rehashed": [], "stale_translation": []}
    touched_sr: set[str] = set()
    reviewed_en = {c["id"] for c in spec["changes"] if c["kind"] == "lesson" and c["language"] == "en"}

    for ch in spec["changes"]:
        label = f"{ch['id']}/{ch['language']}/{ch['field']}"
        try:
            if ch["kind"] == "lesson":
                target = records[ch["id"]]["lesson"] if ch["language"] == "sr" else i18n["lessons"][ch["id"]]
            else:
                target = _drill_sr(coach, ch["id"]) if ch["language"] == "sr" else i18n["drills"][ch["id"]]
            current = _get(target, ch["field"])
        except (KeyError, IndexError, ValueError):
            report["missing"].append(label)
            continue
        if current == ch["after"]:
            report["already"].append(label)
        elif current == ch["before"]:
            _set(target, ch["field"], ch["after"])
            report["applied"].append(label)
            if ch["kind"] == "lesson" and ch["language"] == "sr":
                touched_sr.add(ch["id"])
        else:
            report["conflicts"].append(label)

    if report["conflicts"] or report["missing"]:
        return report, {}

    for lid in sorted(touched_sr):
        rec = records[lid]
        rec["hash"] = content_hash(rec["lesson"])
        rec["version"] = spec["record_version"]
        report["rehashed"].append(lid)
        if lid in reviewed_en:
            i18n["lessons"][lid]["source_hash"] = rec["hash"]
        else:
            report["stale_translation"].append(lid)
    if not report["applied"]:
        return report, {}
    return report, {"lessons.json": lessons, "i18n.en.json": i18n, "coach.json": coach}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("corrections")
    ap.add_argument("--data-dir", default=str(DATA))
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args(argv)

    spec = json.loads(Path(args.corrections).read_text(encoding="utf-8"))
    errors = validate(spec)
    if errors:
        print("Ispravke nisu ispravne:\n  " + "\n  ".join(errors))
        return 1
    report, files = apply(spec, Path(args.data_dir))
    for name, items in report.items():
        if items:
            print(f"{name}: {', '.join(items)}")
    if report["conflicts"] or report["missing"]:
        print("Sukob: trenutni tekst se ne poklapa s 'before'. Ništa nije upisano.")
        return 2
    if not args.dry_run:
        for name, value in files.items():
            write_json(Path(args.data_dir) / name, value)
    return 0


if __name__ == "__main__":
    sys.exit(main())
