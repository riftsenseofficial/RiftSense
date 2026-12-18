"""Run the 20 LoL Coach v1 evals through the real answer path (search + Gemini) for a human review.

    GEMINI_API_KEY=... python -m scripts.eval_lol_coach [--set bcs|en] [--out eval-report.md]

--set bcs: the package's 20 BCS evals, answers in BCS. --set en: the 20 English evals, answers in English.

Only `query` and `role` go to the coach, as the package requires. Retrieval is scored automatically
(top 3 contains one of `expected_any`). The answer text is NOT scored automatically: the report puts
each answer next to its `expect` / `avoid` so a person can judge it. Without a key the answers come
from the rule text and the report says so. Costs one Gemini call per eval (20 in total).
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
from pathlib import Path

import httpx

from app.services import coach_kb
from app.services.llm import GeminiClient

DATA = Path(__file__).resolve().parent.parent / "tests" / "data"
SETS = {"bcs": ("lol_coach_v1_evals.json", "sr"), "en": ("lol_coach_v1_evals_en.json", "en")}


async def run(out: Path, which: str = "bcs") -> None:
    name, lang = SETS[which]
    evals = json.loads((DATA / name).read_text(encoding="utf-8"))["evals"]
    key = os.environ.get("GEMINI_API_KEY")
    async with httpx.AsyncClient() as http:
        llm = GeminiClient(http, key, os.environ.get("GEMINI_MODEL", "gemini-3.5-flash"), 25) if key else None
        lines = [f"# LoL Coach v1 eval {which} ({'Gemini' if llm else 'bez modela: tekst iz pravila'})", ""]
        hits = 0
        for ev in evals:
            res = await coach_kb.answer(llm, ev["query"], role=ev["role"], phase="review", lang=lang)
            got = [x.id for x in res.lessons]
            hit = bool(set(got) & set(ev["expected_any"]))
            hits += hit
            lines += [f"## {ev['id']} ({ev['role']}) {'OK' if hit else 'PROMAŠAJ'} pretraga",
                      f"- Pitanje: {ev['query']}", f"- Pronađeno: {', '.join(got) or 'ništa'} | očekivano: "
                      f"{', '.join(ev['expected_any'])} | izabrano: {res.lesson_id} ({res.source})",
                      f"- Odgovor: {res.answer}", f"- Potpitanje: {res.question or '-'}",
                      f"- Treba: {ev['expect']}", f"- Izbjeći: {ev['avoid']}", "- Ocjena (ručno): ", ""]
        lines.insert(1, f"Pretraga top 3: {hits}/{len(evals)}. Sadržaj odgovora ocjenjuje čovjek.")
    out.write_text("\n".join(lines), encoding="utf-8")
    print(f"top 3 {hits}/{len(evals)}, izvještaj: {out}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="lol-coach-eval-report.md")
    ap.add_argument("--set", choices=sorted(SETS), default="bcs")
    a = ap.parse_args()
    asyncio.run(run(Path(a.out), a.set))
