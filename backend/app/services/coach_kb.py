"""LoL Coach v1: the question-driven coaching knowledge base (80 lessons) for prep and post-game review.

This sits next to `lessons.py` (the short, number-free lessons the app shows on fixed screens by
mistake category) and does a different job: a player asks something in their own words, we find
at most three lessons that fit that situation and role, and the Coach answers with ONE of them.

Data: app/data/lol_coach_v1/, written by scripts/import_lol_coach.py from the package. Only
`lessons` is searchable; `evals` live in tests/data and are never loaded here.

Rules carried over from the package (and from Riot's third-party rules):
  * never send the whole knowledge base to the model: only the (at most three) matched lessons,
    the question, the role and, when present, the player's previous task for those lessons;
  * no player names, Riot IDs, chat or secrets go to the model;
  * prep and post-game only. Not wired to the in-game WebSocket coach, which stays facts-only;
  * numbers in a Gemini answer must appear in the input (`knowledge.grounded`), otherwise the
    rule-based text is used;
  * quiz answers are kept apart from real-game observations (separate `source`).
"""

from __future__ import annotations

import json
import re
import unicodedata
from functools import lru_cache
from pathlib import Path

from pydantic import BaseModel

from app.services.knowledge import grounded
from app.services.llm import LLM, clean, short

DATA = Path(__file__).resolve().parent.parent / "data" / "lol_coach_v1"

# App roles (Riot teamPosition) and the package's aliases -> package role.
ROLE_ALIASES = {
    "top": "top", "jungle": "jungle", "jg": "jungle", "jungler": "jungle", "mid": "mid", "middle": "mid",
    "adc": "adc", "bot": "adc", "bottom": "adc", "support": "support", "sup": "support", "supp": "support",
    "utility": "support",
}
APP_ROLE = {"top": "TOP", "jungle": "JUNGLE", "mid": "MIDDLE", "adc": "BOTTOM", "support": "UTILITY"}

# Post-game mistake categories (services/postgame.py) -> how a player would describe them.
CATEGORY_QUERIES = {
    "deaths": "umirem previše pozicioniranje smrt",
    "farming": "gubim farm low cs last hit",
    "vision": "vizija ward kontrola",
    "objective": "zmaj baron objektivi",
    "build": "build itemi kupovina",
}
SOURCES = ("quiz", "self_report", "review")
MAX_LESSONS = 3


# ---- loading --------------------------------------------------------------

class KbLesson(BaseModel):
    key: str  # "<namespace>:<id>", stable across text corrections
    version: str
    id: str
    oblast: str
    tema: str
    uloge: list[str]
    nivo: str
    signal: str
    savjet: str
    izuzetak: str
    vjezba: str
    mjera: str
    kljucne_fraze: list[str]


class KnowledgeBase(BaseModel):
    namespace: str
    version: str
    lessons: list[KbLesson]
    coach_prompt: str
    dialogues: list[dict]
    training_pairs: list[dict]
    reading: list[dict] = []

    @property
    def by_id(self) -> dict[str, KbLesson]:
        return {les.id: les for les in self.lessons}


@lru_cache(maxsize=4)
def load(data_dir: str | None = None) -> KnowledgeBase:
    base = Path(data_dir) if data_dir else DATA
    lessons = json.loads((base / "lessons.json").read_text(encoding="utf-8"))
    coach = json.loads((base / "coach.json").read_text(encoding="utf-8"))
    return KnowledgeBase(
        namespace=lessons["namespace"], version=lessons["version"],
        lessons=[KbLesson(key=r["key"], version=r["version"], **r["lesson"]) for r in lessons["records"]],
        coach_prompt=coach["coach_prompt"], dialogues=coach["dialogues"],
        training_pairs=coach["training_pairs"], reading=coach.get("reading", []),
    )


# ---- search (same scoring as the package's search.mjs, so results match its own checks) ----

_IGNORED = set(
    "ako ali kako kad kada da sto sta gdje koji koju ko sve ne nisam nije nismo smo mi me ga je na ni li se "
    "sada moj moja nas sam da zato bez imam imamo iz bilo bio bas kao dok jos malo taj tom uvijek mogu njemu "
    "njega poslije posle the and for how who what was with".split()
)


def normalize(text: str | None) -> str:
    """Lower case, đ -> dj, no diacritics, only a-z0-9: "Krađa kampova" == "kradja kampova"."""
    x = str(text or "").lower().replace("đ", "dj")
    x = "".join(c for c in unicodedata.normalize("NFD", x) if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", " ", x).strip()


def _tokens(text: str) -> set[str]:
    return {t for t in normalize(text).split(" ") if len(t) >= 3 and t not in _IGNORED}


def to_role(role: str | None) -> str | None:
    """Package role for an app role or alias; '' / None = unknown role (no filter)."""
    raw = normalize(role)
    if not raw:
        return None
    return ROLE_ALIASES.get(raw, raw)


def search(query: str, role: str | None = None, *, limit: int = MAX_LESSONS,
           kb: KnowledgeBase | None = None) -> list[KbLesson]:
    """At most three lessons for this situation. Known role filters first, then the situation is
    ranked by exact key phrases, title, situation words and word stems. Empty when nothing fits."""
    kb = kb or load()
    position = to_role(role)
    q = normalize(query)
    if not q:
        return []
    phrase = f" {q} "
    q_words = _tokens(q)
    scored = []
    for les in kb.lessons:
        if position and position not in les.uloge:
            continue
        tags = [normalize(t) for t in les.kljucne_fraze]
        matches = [t for t in tags if f" {t} " in phrase]
        exact = max([0] + [min(18, 5 + 4 * (len(t.split(" ")) - 1)) for t in matches]) + max(0, len(matches) - 1) * 1.5
        title, keys, situation = _tokens(les.tema), _tokens(" ".join(tags)), _tokens(les.signal)
        lexical = 0.0
        for w in q_words:
            if w in keys:
                lexical += 2
            elif w in title:
                lexical += 1.6
            elif w in situation:
                lexical += 0.45
            elif len(w) >= 5 and any(len(k) >= 5 and k[:5] == w[:5] for k in keys):
                lexical += 1.25
        if exact == 0 and lexical < 2.75:
            continue
        score = exact + lexical + (0.75 if position and len(les.uloge) == 1 else 0)
        scored.append((score, les))
    scored.sort(key=lambda s: (-s[0], s[1].id))
    return [les for _, les in scored[: max(0, min(MAX_LESSONS, int(limit)))]]


# ---- answers ---------------------------------------------------------------

class LessonCard(BaseModel):
    id: str
    oblast: str
    tema: str
    nivo: str
    savjet: str
    izuzetak: str
    vjezba: str
    mjera: str


def card(les: KbLesson) -> LessonCard:
    return LessonCard(**les.model_dump(include=set(LessonCard.model_fields)))


class PriorTask(BaseModel):
    lesson_id: str
    source: str
    successes: int
    opportunities: int
    rate: float | None


class Answer(BaseModel):
    role: str | None
    phase: str
    answer: str
    question: str | None = None  # the one question that would change the decision
    lesson_id: str | None = None  # the lesson the answer is built on (one priority)
    lessons: list[LessonCard] = []  # what retrieval found (max three)
    drill: str | None = None  # task for the next three comparable games
    measure: str | None = None
    source: str = "rules"  # gemini | rules


NO_HIT_QUESTION = (
    "Da bih izabrao pravi savjet, opiši jedan konkretan trenutak: na kojoj si ulozi, šta je bilo na mapi "
    "(wave, zdravlje, gdje je protivnički jungler) i koje dvije opcije si imao?"
)

ANSWER_FORMAT = (
    "\n\nFormat za RiftSense: dobijaš 'pitanje', 'uloga', 'faza' (prep = prije meča, review = poslije meča), "
    "'lekcije' (najviše tri, već izabrane pretragom) i možda 'prethodni_zadatak' i 'primjer' (izmišljen razgovor "
    "koji pokazuje ton). Izaberi JEDNU lekciju i vrati njen id u 'lesson_id', ili \"none\" ako nijedna ne odgovara. "
    "U 'text' napiši do 600 znakova: kratko opažanje, razlog, alternativu i vježbu za sljedeće tri partije. "
    "Ako nedostaje presudna činjenica, u 'question' postavi jedno kratko pitanje, inače prazan string. "
    "Ne koristi brojeve koji nisu u ulazu. Ne spominji ID lekcije u tekstu. Bez emojija."
)

ANSWER_SCHEMA = {
    "type": "OBJECT",
    "properties": {"lesson_id": {"type": "STRING"}, "text": {"type": "STRING"}, "question": {"type": "STRING"}},
    "required": ["lesson_id", "text", "question"],
}


def _lesson_data(les: KbLesson) -> dict:
    return les.model_dump(include={"id", "oblast", "tema", "nivo", "signal", "savjet", "izuzetak", "vjezba", "mjera"})


def rules_answer(found: list[KbLesson], *, role: str | None, phase: str) -> Answer:
    if not found:
        return Answer(role=role, phase=phase, answer=NO_HIT_QUESTION, question=NO_HIT_QUESTION)
    top = found[0]
    text = f"{top.savjet} Izuzetak: {top.izuzetak}"
    return Answer(role=role, phase=phase, answer=short(text, 700), lesson_id=top.id,
                  lessons=[card(x) for x in found], drill=top.vjezba, measure=top.mjera)


def build_request(question: str, found: list[KbLesson], *, role: str | None, phase: str,
                  prior: list[PriorTask], kb: KnowledgeBase) -> tuple[str, dict]:
    """The system task and the data for ONE model call: only the matched lessons, never the whole base."""
    data: dict = {"pitanje": clean(question, 600), "uloga": role or "nepoznata", "faza": phase,
                  "lekcije": [_lesson_data(x) for x in found]}
    ids = {x.id for x in found}
    tasks = [p.model_dump() for p in prior if p.lesson_id in ids]
    if tasks:
        data["prethodni_zadatak"] = tasks
    example = next((d for d in kb.dialogues if d.get("role") == role), None)
    if example:
        data["primjer"] = [m["content"] for m in example["messages"][:2]]
    return kb.coach_prompt + ANSWER_FORMAT, data


async def answer(llm: LLM | None, question: str, *, role: str | None = None, phase: str = "review",
                 prior: list[PriorTask] = (), timeout: float | None = None,
                 kb: KnowledgeBase | None = None) -> Answer:
    """Question -> at most three lessons -> one answer. Gemini words it; rules text when Gemini is
    off, fails, picks a lesson we did not send or adds numbers that are not in the input."""
    kb = kb or load()
    position = to_role(role)
    found = search(question, position, kb=kb)
    fallback = rules_answer(found, role=position, phase=phase)
    if llm is None or not found:
        return fallback
    task, data = build_request(question, found, role=position, phase=phase, prior=list(prior), kb=kb)
    out = await llm.generate_json(task=task, data=data, schema=ANSWER_SCHEMA, timeout=timeout)
    if not isinstance(out, dict):
        return fallback
    text, q, lid = (str(out.get(k, "")).strip() for k in ("text", "question", "lesson_id"))
    sources = [json.dumps(data, ensure_ascii=False)]
    if not text or not grounded(text, sources) or (q and not grounded(q, sources)):
        return fallback
    by_id = {x.id: x for x in found}
    if lid not in by_id:
        if lid.lower() == "none" and q:
            return Answer(role=position, phase=phase, answer=short(text, 700), question=short(q, 300),
                          lessons=[card(x) for x in found], source="gemini")
        return fallback
    chosen = by_id[lid]
    return Answer(role=position, phase=phase, answer=short(text, 700), question=short(q, 300) or None,
                  lesson_id=lid, lessons=[card(x) for x in found], drill=chosen.vjezba, measure=chosen.mjera,
                  source="gemini")


# ---- personalised recommendations -----------------------------------------

class Recommendation(BaseModel):
    lesson: LessonCard
    reason: str
    category: str | None = None


def recommend(*, role: str | None, categories: list[str], progress: list[PriorTask], limit: int = 3,
              kb: KnowledgeBase | None = None) -> list[Recommendation]:
    """Lessons for the player's recurring post-game mistakes (most frequent first), skipping a
    lesson they already practise successfully (own reports / reviews, never the quiz alone)."""
    kb = kb or load()
    position = to_role(role)
    mastered = {p.lesson_id for p in progress
                if p.source != "quiz" and p.opportunities >= 3 and p.rate is not None and p.rate >= 0.8}
    out: list[Recommendation] = []
    for cat in dict.fromkeys(categories):
        query = CATEGORY_QUERIES.get(cat)
        if not query:
            continue
        for les in search(query, position, kb=kb):
            if les.id not in mastered and all(r.lesson.id != les.id for r in out):
                out.append(Recommendation(lesson=card(les), category=cat,
                                          reason=f"Greška koja ti se ponavlja u analizama: {cat}."))
                break
        if len(out) >= limit:
            break
    if not out:
        # No analysed games yet: start with the basics for the role (game plan first).
        for les in kb.lessons:
            if les.nivo == "osnove" and (not position or position in les.uloge) and les.id not in mastered:
                out.append(Recommendation(lesson=card(les), reason="Osnova za tvoju ulogu, još nema analiziranih partija."))
            if len(out) >= limit:
                break
    return out[:limit]


# ---- decision drills (quiz) -------------------------------------------------

class Drill(BaseModel):
    id: str
    role: str
    lesson_id: str
    question: str
    choices: list[str]  # no answer key here: it stays on the server until the player answers


class DrillResult(BaseModel):
    id: str
    chosen: int
    correct: bool
    answer_index: int
    feedback: str  # consequence of the chosen option
    best: str  # why the better option is better
    follow_up: str
    lesson: LessonCard
    next_id: str | None = None  # the paired situation where a changed condition changes the decision


def _scenarios(kb: KnowledgeBase) -> list[tuple[str, dict]]:
    return [(pair["role"], s) for pair in kb.training_pairs for s in pair["scenarios"]]


def drills(role: str | None = None, *, kb: KnowledgeBase | None = None) -> list[Drill]:
    kb = kb or load()
    position = to_role(role)
    return [Drill(id=s["id"], role=r, lesson_id=s["lesson_id"], question=s["question"], choices=s["choices"])
            for r, s in _scenarios(kb) if not position or r == position]


def check_drill(drill_id: str, chosen: int, *, kb: KnowledgeBase | None = None) -> DrillResult | None:
    kb = kb or load()
    for pair in kb.training_pairs:
        ids = [s["id"] for s in pair["scenarios"]]
        for i, s in enumerate(pair["scenarios"]):
            if s["id"] != drill_id:
                continue
            if not 0 <= chosen < len(s["choices"]):
                return None
            best = s["answer_index"]
            nxt = ids[i + 1] if i + 1 < len(ids) else None
            return DrillResult(id=s["id"], chosen=chosen, correct=chosen == best, answer_index=best,
                               feedback=s["feedback"][chosen], best=s["feedback"][best], follow_up=s["follow_up"],
                               lesson=card(kb.by_id[s["lesson_id"]]), next_id=nxt)
    return None


def rate(successes: int, opportunities: int) -> float | None:
    """Success rate; None when there was no opportunity ("bez prilike" is not a failure)."""
    return None if opportunities <= 0 else round(successes / opportunities, 4)
