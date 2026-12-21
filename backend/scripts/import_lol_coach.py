"""Import the "LoL Coach v1" knowledge package into the Coach's local knowledge base.

    python scripts/import_lol_coach.py path/to/LoL-Coach-v1.json [--replace-conflicts]

What goes where (nothing else from the package is copied):
  app/data/lol_coach_v1/lessons.json  only `lessons`: the searchable knowledge base, one record per lesson
  app/data/lol_coach_v1/coach.json    `coach_prompt`, `dialogues`, `training_pairs`, `reading`
                                      (server side only: the quiz key never leaves the server before an answer)
  tests/data/lol_coach_v1_evals.json  `evals`: test-only, never indexed and never shown to the model

`integration_instructions` (a one-off developer task) and `data_contract` are not imported.

Each lesson is stored under the key "<manifest.namespace>:<id>" with the package version and a content
hash. Importing the same record again changes nothing. A record whose key exists with DIFFERENT content
is a conflict: it is reported and the existing (possibly hand-edited) record is kept, unless
--replace-conflicts is given. The script never touches a database, keys or any outside service.
Exit code: 0 = ok, 1 = invalid package, 2 = conflicts found (nothing replaced).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "app" / "data" / "lol_coach_v1"
EVALS = ROOT / "tests" / "data" / "lol_coach_v1_evals.json"

ROLES = {"top", "jungle", "mid", "adc", "support"}
TEXT_FIELDS = ("id", "oblast", "tema", "nivo", "signal", "savjet", "izuzetak", "vjezba", "mjera")


def content_hash(lesson: dict) -> str:
    return hashlib.sha256(json.dumps(lesson, ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:16]


def validate(pack: dict) -> list[str]:
    errors = []
    for key in ("manifest", "coach_prompt", "lessons", "dialogues", "training_pairs", "evals"):
        if key not in pack:
            errors.append(f"missing field {key}")
    if errors:
        return errors
    seen = set()
    for les in pack["lessons"]:
        lid = les.get("id")
        if lid in seen:
            errors.append(f"duplicate id in package: {lid}")
        seen.add(lid)
        for f in TEXT_FIELDS:
            if not isinstance(les.get(f), str) or not les[f].strip() or "\ufffd" in les[f]:
                errors.append(f"{lid}: bad field {f}")
        if not les.get("uloge") or not set(les["uloge"]) <= ROLES:
            errors.append(f"{lid}: bad roles {les.get('uloge')}")
        if les.get("nivo") not in ("osnove", "napredno"):
            errors.append(f"{lid}: bad level {les.get('nivo')}")
        if len(les.get("kljucne_fraze") or []) < 3:
            errors.append(f"{lid}: too few key phrases")
    counts = pack["manifest"].get("counts", {})
    if counts.get("lessons") not in (None, len(pack["lessons"])):
        errors.append(f"manifest says {counts['lessons']} lessons, package has {len(pack['lessons'])}")
    for pair in pack["training_pairs"]:
        for q in pair["scenarios"]:
            if len(q["choices"]) != 3 or len(q["feedback"]) != 3 or q["answer_index"] not in (0, 1, 2):
                errors.append(f"scenario {q['id']}: needs three choices, three feedbacks, answer 0-2")
            if q["lesson_id"] not in seen:
                errors.append(f"scenario {q['id']}: unknown lesson {q['lesson_id']}")
    for ev in pack["evals"]:
        if not set(ev["expected_any"]) <= seen:
            errors.append(f"eval {ev['id']}: unknown lesson")
    return errors


def merge(existing: dict | None, pack: dict, *, replace_conflicts: bool) -> tuple[dict, dict]:
    ns, version = pack["manifest"]["namespace"], pack["manifest"]["version"]
    records = {r["key"]: r for r in (existing or {}).get("records", [])}
    report = {"added": [], "unchanged": [], "conflicts": [], "replaced": []}
    for les in pack["lessons"]:
        key, h = f"{ns}:{les['id']}", content_hash(les)
        old = records.get(key)
        if old is None:
            records[key] = {"key": key, "version": version, "hash": h, "lesson": les}
            report["added"].append(les["id"])
        elif old["hash"] == content_hash(old["lesson"]) == h:
            report["unchanged"].append(les["id"])
        elif replace_conflicts:
            records[key] = {"key": key, "version": version, "hash": h, "lesson": les}
            report["replaced"].append(les["id"])
        else:
            report["conflicts"].append(les["id"])
    out = {"namespace": ns, "version": version, "language": pack["manifest"].get("language"),
           "records": sorted(records.values(), key=lambda r: r["key"])}
    return out, report


def write_json(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(value, ensure_ascii=False, indent=1) + "\n"
    if not path.exists() or path.read_text(encoding="utf-8") != text:
        path.write_text(text, encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[1])
    ap.add_argument("package")
    ap.add_argument("--replace-conflicts", action="store_true")
    ap.add_argument("--data-dir", default=str(DATA))
    ap.add_argument("--evals", default=str(EVALS))
    args = ap.parse_args(argv)

    pack = json.loads(Path(args.package).read_text(encoding="utf-8"))
    errors = validate(pack)
    if errors:
        print("Paket nije ispravan:\n  " + "\n  ".join(errors))
        return 1

    data = Path(args.data_dir)
    lessons_path = data / "lessons.json"
    existing = json.loads(lessons_path.read_text(encoding="utf-8")) if lessons_path.exists() else None
    merged, report = merge(existing, pack, replace_conflicts=args.replace_conflicts)
    if report["conflicts"]:
        print("Sukob (postojeći zapis je drugačiji, zadržan je postojeći): " + ", ".join(report["conflicts"]))
    write_json(lessons_path, merged)
    write_json(data / "coach.json", {
        "namespace": pack["manifest"]["namespace"], "version": pack["manifest"]["version"],
        "language": pack["manifest"].get("language"), "patch_note": pack["manifest"].get("patch"),
        "coach_prompt": pack["coach_prompt"], "dialogues": pack["dialogues"],
        "training_pairs": pack["training_pairs"], "reading": pack.get("reading", []),
    })
    write_json(Path(args.evals), {"namespace": pack["manifest"]["namespace"],
                                  "version": pack["manifest"]["version"], "evals": pack["evals"]})
    print(f"Lekcija u bazi: {len(merged['records'])} | dodato {len(report['added'])}, "
          f"bez promjene {len(report['unchanged'])}, zamijenjeno {len(report['replaced'])}, "
          f"sukoba {len(report['conflicts'])}")
    return 2 if report["conflicts"] else 0


if __name__ == "__main__":
    sys.exit(main())
