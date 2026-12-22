"""LoL Coach v1: the question-driven coaching knowledge base (80 lessons) for prep and post-game review.

This sits next to `lessons.py` (the short, number-free lessons the app shows on fixed screens by
mistake category) and does a different job: a player asks something in their own words, we find
at most three lessons that fit that situation and role, and the Coach answers with ONE of them.

Data: app/data/lol_coach_v1/
  lessons.json   the package's lessons (BCS), written by scripts/import_lol_coach.py
  coach.json     coach_prompt, dialogues, training_pairs (BCS)
  i18n.en.json   English text for every lesson / drill / dialogue + the English coach prompt, and extra
                 search phrases in English and BCS. Keyed by the original ids; `source_hash` ties each
                 translation to the BCS text it was made from.
Only lessons are searchable; `evals` live in tests/data and are never loaded here.

Languages: the app's selected language decides the answer ("sr" = BCS, "en" = English). Retrieval
does not depend on it: a question is matched against the BCS and the English index of every lesson,
so a player can ask in either language (or mix them) and gets the same lessons.

Rules carried over from the package (and from Riot's third-party rules):
  * never send the whole knowledge base to the model: only the (at most three) matched lessons,
    the question, the role, the earlier turns of this conversation and, when present, the
    player's previous task for those lessons;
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

from pydantic import BaseModel, PrivateAttr

from app.services.knowledge import grounded
from app.services.llm import LLM, clean, short

DATA = Path(__file__).resolve().parent.parent / "data" / "lol_coach_v1"

LANGS = ("sr", "en")
# What the app may send for its language -> the language we answer in.
LANG_ALIASES = {"sr": "sr", "bcs": "sr", "bs": "sr", "hr": "sr", "me": "sr", "cnr": "sr", "sh": "sr",
                "sr-latn": "sr", "en": "en", "en-us": "en", "en-gb": "en"}

# App roles (Riot teamPosition) and the package's aliases -> package role.
ROLE_ALIASES = {
    "top": "top", "toplane": "top", "jungle": "jungle", "jg": "jungle", "jungler": "jungle", "jgl": "jungle",
    "mid": "mid", "middle": "mid", "midlane": "mid", "adc": "adc", "bot": "adc", "bottom": "adc",
    "carry": "adc", "marksman": "adc", "support": "support", "sup": "support", "supp": "support",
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
TEXT_FIELDS = ("tema", "signal", "savjet", "izuzetak", "vjezba", "mjera")


def resolve_lang(lang: str | None) -> str | None:
    """A locale -> "sr" | "en", or None when it is not a language we answer in.
    Exact known aliases first ("sr-latn", "en-gb"), then the base language ("en-CA" -> "en", "bs_BA" -> "sr")."""
    raw = str(lang or "").strip().lower().replace("_", "-")
    if not raw:
        return None
    if raw in LANG_ALIASES:
        return LANG_ALIASES[raw]
    return LANG_ALIASES.get(raw.split("-")[0])


def to_lang(lang: str | None) -> str:
    """App language -> "sr" | "en". Unknown or missing = "sr", the app's default."""
    return resolve_lang(lang) or "sr"


# ---- loading --------------------------------------------------------------

class LessonText(BaseModel):
    tema: str
    signal: str
    savjet: str
    izuzetak: str
    vjezba: str
    mjera: str


class KbLesson(BaseModel):
    key: str  # "<namespace>:<id>", stable across text corrections
    version: str
    hash: str = ""  # hash of the imported BCS record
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
    en: LessonText | None = None
    phrases_en: list[str] = []
    phrases_sr: list[str] = []  # extra BCS phrases on top of the package's kljucne_fraze

    def text(self, lang: str) -> LessonText:
        if lang == "en" and self.en is not None:
            return self.en
        return LessonText(**self.model_dump(include=set(TEXT_FIELDS)))


class KnowledgeBase(BaseModel):
    namespace: str
    version: str
    lessons: list[KbLesson]
    coach_prompt: str
    coach_prompt_en: str | None = None
    dialogues: list[dict]
    training_pairs: list[dict]
    drills_en: dict[str, dict] = {}
    dialogues_en: dict[str, dict] = {}
    reading: list[dict] = []
    _indexes: dict | None = PrivateAttr(default=None)

    @property
    def by_id(self) -> dict[str, KbLesson]:
        return {les.id: les for les in self.lessons}

    def prompt(self, lang: str) -> str:
        return self.coach_prompt_en if lang == "en" and self.coach_prompt_en else self.coach_prompt


@lru_cache(maxsize=4)
def load(data_dir: str | None = None) -> KnowledgeBase:
    base = Path(data_dir) if data_dir else DATA
    lessons = json.loads((base / "lessons.json").read_text(encoding="utf-8"))
    coach = json.loads((base / "coach.json").read_text(encoding="utf-8"))
    i18n_path = base / "i18n.en.json"
    en = json.loads(i18n_path.read_text(encoding="utf-8")) if i18n_path.exists() else {}
    tr = en.get("lessons", {})
    out = []
    for r in lessons["records"]:
        les = r["lesson"]
        t = tr.get(les["id"])
        extra = {}
        if t:
            extra = {"en": LessonText(**{k: t[k] for k in TEXT_FIELDS}), "phrases_en": t.get("phrases_en", []),
                     "phrases_sr": t.get("phrases_sr", [])}
        out.append(KbLesson(key=r["key"], version=r["version"], hash=r.get("hash", ""), **les, **extra))
    return KnowledgeBase(
        namespace=lessons["namespace"], version=lessons["version"], lessons=out,
        coach_prompt=coach["coach_prompt"], coach_prompt_en=en.get("coach_prompt"), dialogues=coach["dialogues"],
        training_pairs=coach["training_pairs"], drills_en=en.get("drills", {}), dialogues_en=en.get("dialogues", {}),
        reading=coach.get("reading", []),
    )


# ---- search ---------------------------------------------------------------
# The scoring is the package's search.mjs (so BCS results match its own checks), run once on the
# BCS index and once on the English index of each lesson; the better of the two counts.

_IGNORED = set(
    # BCS (from search.mjs)
    "ako ali kako kad kada da sto sta gdje koji koju ko sve ne nisam nije nismo smo mi me ga je na ni li se "
    "sada moj moja nas sam da zato bez imam imamo iz bilo bio bas kao dok jos malo taj tom uvijek mogu njemu "
    "njega poslije posle the and for how who what was with "
    # English function words
    "are was were been being has have had does did not don dont can cant could should would will its "
    "this that these those there their they them then than into from about your you our his her him she "
    "what when where which why whom any some just only also very too much many more most get got make "
    "made really always keep kept still even like way going want "
    # pronouns and prepositions (both languages): they carry no topic, the tower side is read separately
    "moj moja moje mog mojeg mojoj mojom mojim moji tvoj tvoja tvoje tvog tvojoj tvojom tvojim nas nasa nase "
    "nasoj nasom nasu nasi vas vasa vase vasoj vasom vasu vasi njihov njihova njihove njihovog njihovoj "
    "njihovom njihovu njihovi njihovim njega njemu nju njoj sebe sebi pred ispred iza preko kroz oko prema "
    "mine ours yours theirs myself himself herself "
    "ili ide idem ides idu trebam trebas treba trebao trebala trebalo should come".split()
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


# Light morphology for BCS and English: "kule/kulom/kula", "gankova/ganks/ganked" and "waveovi/waves"
# meet on one stem. Suffixes are stripped twice at most and a stem keeps at least three letters.
_SUFFIXES = sorted(set(
    "ovima evima ijama ama ima ega emu oga omu ih im om em og oj ov ova ove ovi eve evi a e i u o "  # BCS nouns
    "ati iti eti jem ju amo ate aju imo ite ila ilo ili ala alo ali ao la lo li am "  # BCS verbs
    "ing ed es s".split()), key=len, reverse=True)  # English

# The same game object in either language and its spellings -> one token. Only general LoL
# vocabulary, never wording from an evaluation question.
_CANON = {
    "kul": "kula", "tower": "kula", "turret": "kula", "toranj": "kula", "tornj": "kula",
    "jungler": "jungler", "jungl": "jungler", "dzangl": "jungler", "dzangler": "jungler", "jg": "jungler",
    "wav": "wave", "wave": "wave", "talas": "wave", "tal": "wave",
    "minion": "minion", "minjon": "minion", "creep": "minion",
    "fles": "flash", "flash": "flash", "flas": "flash",
    "ult": "ult", "ulti": "ult", "ultimat": "ult", "ultimate": "ult",
    "gank": "gank", "ganko": "gank",
    "cann": "cannon", "cannon": "cannon", "top minion": "cannon",
    "auto": "auto", "autoattack": "auto", "napad": "napad",
    "hp": "health", "health": "health", "helt": "health", "zdravlj": "health", "zivot": "health",
    "bush": "bush", "grm": "bush", "zbun": "bush",
}

# Names of abilities and summoner spells describe the situation, they are rarely the whole intent:
# "he missed his stun" is about the trade window, not about stuns. They count, but weakly.
_CONTEXT = {"stun", "root", "snare", "ult", "flash", "ignite", "exhaust", "heal", "barrier", "cleanse",
            "ability", "abilit", "skill", "spell", "sposobnost", "cooldown", "cd", "combo", "projectile",
            "projektil", "knock", "knockup", "slow", "charm", "taunt", "dash", "skok"}

_OWN = r"(?:moj\w*|nas\w*|tvoj\w*|vas|vas[aeiou]j?|vasom|our|my|your|own|vlastit\w*)"
_ENEMY = r"(?:protivnick\w*|njihov\w*|their|enemy|enemies|his|her|opponent\w*)"
_TOWER = r"(?:kul\w*|tower\w*|turret\w*|toranj\w*|tornj\w*)"


def _stem(word: str) -> str:
    w = word
    for _ in range(2):
        if w in _CANON:
            break
        for suf in _SUFFIXES:
            if w.endswith(suf) and len(w) - len(suf) >= 3:
                w = w[: -len(suf)]
                break
        else:
            break
    return _CANON.get(w, w)


def _stems(text: str) -> set[str]:
    return {_stem(t) for t in _tokens(text)}


def tower_side(text: str) -> str | None:
    """"own" for "under my/our tower", "enemy" for "their/the enemy tower", else None. Tells dive
    defence (LAN-13) from diving (LAN-14) when both talk about a tower."""
    x = normalize(text)
    own = re.search(rf"\b{_OWN} (?:\w+ )?{_TOWER}", x)
    enemy = re.search(rf"\b{_ENEMY} (?:\w+ )?{_TOWER}", x)
    if bool(own) == bool(enemy):
        return None
    return "own" if own else "enemy"


class _Index:
    __slots__ = ("tags", "stag", "title", "keys", "situation", "side")

    def __init__(self, phrases: list[str], title: str, signal: str) -> None:
        self.tags = [t for t in dict.fromkeys(normalize(p) for p in phrases) if t]
        # the same phrases on stems, so "pod protivnickom kulom" also matches "pod protivnicke kule"
        self.stag = [s for s in dict.fromkeys(" ".join(_stem(w) for w in t.split(" ")) for t in self.tags)
                     if s and " " in s]
        self.title, self.keys, self.situation = _stems(title), _stems(" ".join(self.tags)), _stems(signal)
        self.side = tower_side(f"{title}. {signal}")


def _indexes(kb: KnowledgeBase) -> dict[str, tuple[_Index, ...]]:
    if kb._indexes is not None:
        return kb._indexes
    out = {}
    for les in kb.lessons:
        idx = [_Index(les.kljucne_fraze + les.phrases_sr, les.tema, les.signal)]
        if les.en is not None:
            # English players also use the package's own English terms ("freeze", "last hit", "tilt")
            idx.append(_Index(les.phrases_en + les.kljucne_fraze, les.en.tema, les.en.signal))
        out[les.id] = tuple(idx)
    kb._indexes = out
    return out


class _Query:
    __slots__ = ("phrase", "sphrase", "words", "side")

    def __init__(self, q: str) -> None:
        self.phrase = f" {q} "
        self.sphrase = " " + " ".join(_stem(w) for w in q.split(" ")) + " "
        self.words = _stems(q)
        self.side = tower_side(q)


def _score(idx: _Index, q: _Query) -> float:
    matches = [t for t in idx.tags if f" {t} " in q.phrase]
    exact = max([0] + [min(18, 5 + 4 * (len(t.split(" ")) - 1)) for t in matches]) + max(0, len(matches) - 1) * 1.5
    if not matches:  # inflected multi-word phrase
        smatch = [t for t in idx.stag if f" {t} " in q.sphrase]
        exact = max([0] + [min(14, 4 + 4 * (len(t.split(" ")) - 1)) for t in smatch])
    lexical = topic = 0.0
    for w in q.words:
        if w in idx.keys:
            gain = 2
        elif w in idx.title:
            gain = 1.6
        elif w in idx.situation:
            gain = 0.45
        elif len(w) >= 5 and any(len(k) >= 5 and k[:5] == w[:5] for k in idx.keys):
            gain = 1.25
        else:
            continue
        lexical += gain
        if w not in _CONTEXT:
            topic += gain
    if q.side and idx.side:
        # "my tower" vs a lesson about the enemy tower: the same words, the opposite decision
        lexical += 1.0 if q.side == idx.side else -2.0
    # an ability or summoner name alone ("stun", "flash") is context, not the topic
    if exact == 0 and (lexical < 2.75 or topic < 2):
        return 0.0
    return exact + lexical


# Below this score the best match rests on a few loose words: the coach then asks which situation
# the player means (naming the candidates) instead of advising confidently on a guess.
CONFIDENT_SCORE = 5.0


def rank(query: str, role: str | None = None, *, limit: int = MAX_LESSONS,
         kb: KnowledgeBase | None = None) -> list[tuple[float, KbLesson]]:
    """(score, lesson) for at most three lessons, best first."""
    kb = kb or load()
    indexes = _indexes(kb)
    position = to_role(role)
    q = normalize(query)
    if not q:
        return []
    query_ = _Query(q)
    scored = []
    for les in kb.lessons:
        if position and position not in les.uloge:
            continue
        best = max(_score(i, query_) for i in indexes[les.id])
        if best <= 0:
            continue
        scored.append((best + (0.75 if position and len(les.uloge) == 1 else 0), les))
    scored.sort(key=lambda s: (-s[0], s[1].id))
    return scored[: max(0, min(MAX_LESSONS, int(limit)))]


def search(query: str, role: str | None = None, *, limit: int = MAX_LESSONS,
           kb: KnowledgeBase | None = None) -> list[KbLesson]:
    """At most three lessons for this situation, whatever language the question is in. A known
    role filters first, then the situation is ranked by exact phrases, title, situation words and
    word stems. Empty when nothing fits."""
    return [les for _, les in rank(query, role, limit=limit, kb=kb)]


def confident_search(query: str, role: str | None = None, *,
                     kb: KnowledgeBase | None = None) -> tuple[list[KbLesson], bool]:
    """Lessons plus whether the best one is a confident match."""
    found = rank(query, role, kb=kb)
    return [les for _, les in found], bool(found) and found[0][0] >= CONFIDENT_SCORE


# ---- answers ---------------------------------------------------------------

class LessonCard(BaseModel):
    id: str
    lang: str = "sr"
    oblast: str
    tema: str
    nivo: str
    savjet: str
    izuzetak: str
    vjezba: str
    mjera: str


def card(les: KbLesson, lang: str = "sr") -> LessonCard:
    t = les.text(lang)
    return LessonCard(id=les.id, lang="en" if lang == "en" and les.en else "sr", oblast=les.oblast, nivo=les.nivo,
                      **t.model_dump(exclude={"signal"}))


class PriorTask(BaseModel):
    lesson_id: str
    source: str
    successes: int
    opportunities: int
    rate: float | None


class Turn(BaseModel):
    question: str  # what the player asked or answered
    answer: str  # what the coach said
    clarification: str | None = None  # the coach's follow-up question, if it asked one (optional: older stored turns have none)


class Conversation(BaseModel):
    """One coaching conversation: the original question stays the anchor for every follow-up."""
    id: str
    question: str  # the original coaching question
    role: str | None = None
    phase: str = "review"
    lang: str = "sr"
    lesson_ids: list[str] = []  # lessons found for the original question
    turns: list[Turn] = []

    MAX_TURNS: int = 6


class Answer(BaseModel):
    role: str | None
    phase: str
    lang: str = "sr"
    answer: str
    question: str | None = None  # the one question that would change the decision
    lesson_id: str | None = None  # the lesson the answer is built on (one priority)
    lessons: list[LessonCard] = []  # what retrieval found (max three)
    drill: str | None = None  # task for the next three comparable games
    measure: str | None = None
    source: str = "rules"  # gemini | rules
    confident: bool = True  # False: a weak match, so the coach asks which situation is meant
    conversation_id: str | None = None
    original_question: str | None = None  # set on follow-ups


TEXTS = {
    "sr": {
        "no_hit": "Da bih izabrao pravi savjet, opiši jedan konkretan trenutak: na kojoj si ulozi, šta je bilo na "
                  "mapi (wave, zdravlje, gdje je protivnički jungler) i koje dvije opcije si imao?",
        "unsure": "Nisam siguran na koju situaciju misliš. Je li riječ o: {topics}? Napiši koja je najbliža ili "
                  "opiši jedan konkretan trenutak.",
        "exception": "Izuzetak",
        "reason_mistake": "Greška koja ti se ponavlja u analizama: {cat}.",
        "reason_start": "Osnova za tvoju ulogu, još nema analiziranih partija.",
        "categories": {"deaths": "smrti", "farming": "farma", "vision": "vizija", "objective": "objektivi",
                       "build": "build"},
    },
    "en": {
        "no_hit": "To pick the right advice, describe one concrete moment: which role you played, what was on the "
                  "map (wave, health, where the enemy jungler was) and which two options you had.",
        "unsure": "I'm not sure which situation you mean. Is it about: {topics}? Tell me which one is closest, "
                  "or describe one specific moment.",
        "exception": "Exception",
        "reason_mistake": "A mistake that keeps coming back in your reviews: {cat}.",
        "reason_start": "A basic lesson for your role; there are no analysed games yet.",
        "categories": {"deaths": "deaths", "farming": "farming", "vision": "vision", "objective": "objectives",
                       "build": "build"},
    },
}
NO_HIT_QUESTION = TEXTS["sr"]["no_hit"]

OTHER_MODE = {
    "sr": "Baza znanja Coach-a za sada pokriva Summoner's Rift. Za {mode} ne dajem savjete iz nje, jer zmaj, "
          "wardovi, laning i povratak u bazu tamo ne postoje ili rade drugačije.",
    "en": "The Coach's knowledge base covers Summoner's Rift for now. I won't give advice from it for {mode}, "
          "because dragons, wards, laning and recalls don't exist there or work differently.",
}


def other_mode_answer(mode, *, role: str | None, phase: str, lang: str = "sr") -> Answer:
    """Answer for a question about ARAM / Arena / URF / TFT: no Rift lessons pretending to fit."""
    lang = to_lang(lang)
    return Answer(role=role, phase=phase, lang=lang, answer=OTHER_MODE[lang].format(mode=mode.name),
                  lessons=[], confident=False)

ANSWER_FORMAT = {
    "sr": (
        "\n\nFormat za RiftSense: odgovori na bosanskom/hrvatskom/srpskom (latinica). Dobijaš 'pitanje', 'uloga', "
        "'faza' (prep = prije meča, review = poslije meča), 'lekcije' (najviše tri, već izabrane pretragom) i možda "
        "'prvo_pitanje' i 'razgovor' (ranije u istom razgovoru, uz 'pitanje_trenera' ako si nešto pitao: novo 'pitanje' može biti odgovor na to; drži se prvog pitanja), 'prethodni_zadatak' i "
        "'primjer' (izmišljen razgovor koji pokazuje ton). Izaberi JEDNU lekciju i vrati njen id u 'lesson_id', ili "
        "\"none\" ako nijedna ne odgovara. U 'text' napiši do 600 znakova: kratko opažanje, razlog, alternativu i "
        "vježbu za sljedeće tri partije. Ako nedostaje presudna činjenica, u 'question' postavi jedno kratko pitanje, "
        "inače prazan string. Ne koristi brojeve koji nisu u ulazu. Ne spominji ID lekcije u tekstu. Bez emojija."
    ),
    "en": (
        "\n\nRiftSense format: answer in English. You get 'question', 'role', 'phase' (prep = before the game, "
        "review = after the game), 'lessons' (at most three, already chosen by search) and maybe "
        "'original_question' and 'conversation' (earlier in the same conversation, with 'coach_question' when you asked something: the new 'question' may be the answer to it; stay on the original question), "
        "'previous_task' and 'example' (an invented conversation that shows the tone). Pick ONE lesson and return its "
        "id in 'lesson_id', or \"none\" if none fits. In 'text' write up to 600 characters: a short observation, the "
        "reason, an alternative and a drill for the next three games. If a decisive fact is missing, ask one short "
        "question in 'question', otherwise an empty string. Use no numbers that are not in the input. Don't mention "
        "the lesson ID in the text. No emojis."
    ),
}

ANSWER_SCHEMA = {
    "type": "OBJECT",
    "properties": {"lesson_id": {"type": "STRING"}, "text": {"type": "STRING"}, "question": {"type": "STRING"}},
    "required": ["lesson_id", "text", "question"],
}


def _lesson_data(les: KbLesson, lang: str) -> dict:
    return {"id": les.id, "oblast": les.oblast, "nivo": les.nivo, **les.text(lang).model_dump()}


def rules_answer(found: list[KbLesson], *, role: str | None, phase: str, lang: str = "sr",
                 confident: bool = True) -> Answer:
    """The answer without the model, in the app's language: the best lesson's advice and exception,
    or, for a weak match, one targeted question that names the candidate situations."""
    tx = TEXTS[lang]
    if not found:
        return Answer(role=role, phase=phase, lang=lang, answer=tx["no_hit"], question=tx["no_hit"])
    if not confident:
        topics = " / ".join(f"«{x.text(lang).tema}»" for x in found)
        q = tx["unsure"].format(topics=topics)
        return Answer(role=role, phase=phase, lang=lang, answer=q, question=q, confident=False,
                      lessons=[card(x, lang) for x in found])
    top = found[0]
    t = top.text(lang)
    return Answer(role=role, phase=phase, lang=lang, answer=short(f"{t.savjet} {tx['exception']}: {t.izuzetak}", 700),
                  lesson_id=top.id, lessons=[card(x, lang) for x in found], drill=t.vjezba, measure=t.mjera)


def build_request(question: str, found: list[KbLesson], *, role: str | None, phase: str,
                  prior: list[PriorTask], kb: KnowledgeBase, lang: str = "sr",
                  conversation: Conversation | None = None) -> tuple[str, dict]:
    """The system task and the data for ONE model call: only the matched lessons, never the whole base."""
    en = lang == "en"
    k = (lambda sr, e: e if en else sr)
    data: dict = {k("pitanje", "question"): clean(question, 600), k("uloga", "role"): role or k("nepoznata", "unknown"),
                  k("faza", "phase"): phase, k("lekcije", "lessons"): [_lesson_data(x, lang) for x in found]}
    if conversation is not None and conversation.turns:
        data[k("prvo_pitanje", "original_question")] = clean(conversation.question, 600)
        history = []
        for t in conversation.turns[-3:]:
            turn = {k("igrac", "player"): clean(t.question, 400), k("trener", "coach"): clean(t.answer, 700)}
            if t.clarification and t.clarification.strip() != t.answer.strip():
                turn[k("pitanje_trenera", "coach_question")] = clean(t.clarification, 300)
            history.append(turn)
        data[k("razgovor", "conversation")] = history
    ids = {x.id for x in found}
    tasks = [p.model_dump() for p in prior if p.lesson_id in ids]
    if tasks:
        data[k("prethodni_zadatak", "previous_task")] = tasks
    example = next((d for d in kb.dialogues if d.get("role") == role), None)
    if example:
        msgs = kb.dialogues_en.get(example["id"], {}).get("messages") if en else None
        data[k("primjer", "example")] = msgs or [m["content"] for m in example["messages"][:2]]
    return kb.prompt(lang) + ANSWER_FORMAT[lang], data


def retrieve(question: str, role: str | None, *, conversation: Conversation | None = None,
             kb: KnowledgeBase | None = None) -> list[KbLesson]:
    return retrieve_scored(question, role, conversation=conversation, kb=kb)[0]


def retrieve_scored(question: str, role: str | None, *, conversation: Conversation | None = None,
                    kb: KnowledgeBase | None = None) -> tuple[list[KbLesson], bool]:
    """(lessons, confident). A follow-up is searched together with the original question, so "I mostly
    hit them, but I back when the tower already killed the wave" (or a bare "yes" to the coach's
    question) stays about the question it answers. If the combined text matches nothing, the lessons
    of the original question are kept, but only those that fit the CURRENT role: after a role switch
    an old role-only lesson never comes back."""
    kb = kb or load()
    if conversation is None:
        return confident_search(question, role, kb=kb)
    found, sure = confident_search(f"{conversation.question} {question}", role, kb=kb)
    if found:
        return found, sure
    position = to_role(role)
    by_id = kb.by_id
    kept = [by_id[i] for i in conversation.lesson_ids if i in by_id]
    kept = [x for x in kept if not position or position in x.uloge][:MAX_LESSONS]
    return kept, bool(kept)


async def answer(llm: LLM | None, question: str, *, role: str | None = None, phase: str = "review",
                 lang: str = "sr", prior: list[PriorTask] = (), timeout: float | None = None,
                 conversation: Conversation | None = None, kb: KnowledgeBase | None = None) -> Answer:
    """Question -> at most three lessons -> one answer in the app's language. Gemini words it; rules
    text when Gemini is off, fails, picks a lesson we did not send or adds numbers that are not in
    the input."""
    kb = kb or load()
    lang = to_lang(lang)
    position = to_role(role)
    found, sure = retrieve_scored(question, position, conversation=conversation, kb=kb)
    fallback = rules_answer(found, role=position, phase=phase, lang=lang, confident=sure)
    extra = {"conversation_id": conversation.id if conversation else None,
             "original_question": conversation.question if conversation and conversation.turns else None}
    fallback = fallback.model_copy(update=extra)
    if llm is None or not found or not sure:
        return fallback  # a weak match asks the targeted question; the model never advises on a guess
    task, data = build_request(question, found, role=position, phase=phase, prior=list(prior), kb=kb, lang=lang,
                               conversation=conversation)
    out = await llm.generate_json(task=task, data=data, schema=ANSWER_SCHEMA, timeout=timeout)
    if not isinstance(out, dict):
        return fallback
    text, q, lid = (str(out.get(k, "")).strip() for k in ("text", "question", "lesson_id"))
    sources = [json.dumps(data, ensure_ascii=False)]
    if not text or not grounded(text, sources) or (q and not grounded(q, sources)):
        return fallback
    by_id = {x.id: x for x in found}
    cards = [card(x, lang) for x in found]
    if lid not in by_id:
        if lid.lower() == "none" and q:
            return Answer(role=position, phase=phase, lang=lang, answer=short(text, 700), question=short(q, 300),
                          lessons=cards, source="gemini", **extra)
        return fallback
    t = by_id[lid].text(lang)
    return Answer(role=position, phase=phase, lang=lang, answer=short(text, 700), question=short(q, 300) or None,
                  lesson_id=lid, lessons=cards, drill=t.vjezba, measure=t.mjera, source="gemini", **extra)


def remember(conversation: Conversation, question: str, res: Answer) -> Conversation:
    """Adds this turn. The first turn fixes the original question and its lessons."""
    conv = conversation.model_copy(deep=True)
    if not conv.turns:
        conv.lesson_ids = [x.id for x in res.lessons]
    clar = short(res.question, 300) if res.question and res.question.strip() != res.answer.strip() else None
    conv.turns = (conv.turns + [Turn(question=short(question, 600), answer=short(res.answer, 700),
                                     clarification=clar)])[-conv.MAX_TURNS:]
    return conv


# ---- personalised recommendations -----------------------------------------

class Recommendation(BaseModel):
    lesson: LessonCard
    reason: str
    category: str | None = None


def recommend(*, role: str | None, categories: list[str], progress: list[PriorTask], limit: int = 3,
              lang: str = "sr", kb: KnowledgeBase | None = None) -> list[Recommendation]:
    """Lessons for the player's recurring post-game mistakes (most frequent first), skipping a
    lesson they already practise successfully (own reports / reviews, never the quiz alone)."""
    kb = kb or load()
    lang = to_lang(lang)
    tx = TEXTS[lang]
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
                out.append(Recommendation(lesson=card(les, lang), category=cat,
                                          reason=tx["reason_mistake"].format(cat=tx["categories"].get(cat, cat))))
                break
        if len(out) >= limit:
            break
    if not out:
        # No analysed games yet: start with the basics for the role (game plan first).
        for les in kb.lessons:
            if les.nivo == "osnove" and (not position or position in les.uloge) and les.id not in mastered:
                out.append(Recommendation(lesson=card(les, lang), reason=tx["reason_start"]))
            if len(out) >= limit:
                break
    return out[:limit]


# ---- decision drills (quiz) -------------------------------------------------

class Drill(BaseModel):
    id: str
    role: str
    lang: str = "sr"
    lesson_id: str
    question: str
    choices: list[str]  # no answer key here: it stays on the server until the player answers


class DrillResult(BaseModel):
    id: str
    lang: str = "sr"
    chosen: int
    correct: bool
    answer_index: int
    feedback: str  # consequence of the chosen option
    best: str  # why the better option is better
    follow_up: str
    lesson: LessonCard
    next_id: str | None = None  # the paired situation where a changed condition changes the decision


def _localized(s: dict, lang: str, kb: KnowledgeBase) -> tuple[dict, str]:
    """The scenario's text in the app's language; the answer key always comes from the original."""
    tr = kb.drills_en.get(s["id"]) if lang == "en" else None
    if not tr:
        return s, "sr"
    return {**s, "question": tr["question"], "choices": tr["choices"], "feedback": tr["feedback"],
            "follow_up": tr["follow_up"]}, "en"


def drills(role: str | None = None, *, lang: str = "sr", kb: KnowledgeBase | None = None) -> list[Drill]:
    kb = kb or load()
    lang = to_lang(lang)
    position = to_role(role)
    out = []
    for pair in kb.training_pairs:
        if position and pair["role"] != position:
            continue
        for s in pair["scenarios"]:
            loc, used = _localized(s, lang, kb)
            out.append(Drill(id=s["id"], role=pair["role"], lang=used, lesson_id=s["lesson_id"],
                             question=loc["question"], choices=loc["choices"]))
    return out


def check_drill(drill_id: str, chosen: int, *, lang: str = "sr", kb: KnowledgeBase | None = None) -> DrillResult | None:
    kb = kb or load()
    lang = to_lang(lang)
    for pair in kb.training_pairs:
        ids = [s["id"] for s in pair["scenarios"]]
        for i, s in enumerate(pair["scenarios"]):
            if s["id"] != drill_id:
                continue
            if not 0 <= chosen < len(s["choices"]):
                return None
            loc, used = _localized(s, lang, kb)
            best = s["answer_index"]
            nxt = ids[i + 1] if i + 1 < len(ids) else None
            return DrillResult(id=s["id"], lang=used, chosen=chosen, correct=chosen == best, answer_index=best,
                               feedback=loc["feedback"][chosen], best=loc["feedback"][best],
                               follow_up=loc["follow_up"], lesson=card(kb.by_id[s["lesson_id"]], lang), next_id=nxt)
    return None


def rate(successes: int, opportunities: int) -> float | None:
    """Success rate; None when there was no opportunity ("bez prilike" is not a failure)."""
    return None if opportunities <= 0 else round(successes / opportunities, 4)
