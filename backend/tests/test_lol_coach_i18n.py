"""LoL Coach v1 in two languages: English translations, language-aware answers, follow-up context and
the three separate retrieval checks (package BCS evals, the user's English evals, unseen holdout)."""

import json
import re
from pathlib import Path

import pytest

from app.services import coach_kb
from tests.conftest import auth, paid_user

DATA = Path(__file__).parent / "data"
KB = coach_kb.load()
BCS_EVALS = json.loads((DATA / "lol_coach_v1_evals.json").read_text(encoding="utf-8"))["evals"]
EN_EVALS = json.loads((DATA / "lol_coach_v1_evals_en.json").read_text(encoding="utf-8"))["evals"]
HOLDOUT2 = json.loads((DATA / "lol_coach_v1_holdout2.json").read_text(encoding="utf-8"))["questions"]
HOLDOUT = json.loads((DATA / "lol_coach_v1_holdout.json").read_text(encoding="utf-8"))["questions"]
I18N = json.loads((coach_kb.DATA / "i18n.en.json").read_text(encoding="utf-8"))
BCS_LETTERS = re.compile("[čćšžđČĆŠŽĐ]")


class FakeLLM:
    def __init__(self, answer):
        self.answer, self.calls = answer, []

    async def generate_json(self, **kw):
        self.calls.append(kw)
        return self.answer(kw) if callable(self.answer) else self.answer


def score(items) -> tuple[int, int, list]:
    """(top-1 hits, top-3 hits, misses). An empty expected_any means nothing should be found."""
    t1 = t3 = 0
    misses = []
    for e in items:
        found = [x.id for x in coach_kb.search(e["query"], e["role"])]  # only query and role
        exp = set(e["expected_any"])
        ok3 = (not exp and not found) or bool(exp & set(found))
        ok1 = (not exp and not found) or (bool(found) and found[0] in exp)
        t1, t3 = t1 + ok1, t3 + ok3
        if not ok3:
            misses.append((e["id"], found, sorted(exp)))
    return t1, t3, misses


# ---- translations -----------------------------------------------------------

def test_every_lesson_has_an_english_version_with_the_same_id():
    assert set(I18N["lessons"]) == {les.id for les in KB.lessons}
    for les in KB.lessons:
        assert les.en is not None, les.id
        for field in coach_kb.TEXT_FIELDS:
            text = getattr(les.en, field)
            assert text.strip() and not BCS_LETTERS.search(text), (les.id, field)
        assert les.phrases_en and len(set(les.phrases_en)) == len(les.phrases_en), les.id
        # the BCS original is untouched and still shown in BCS
        assert les.text("sr").savjet == les.savjet and les.text("en").savjet != les.savjet


def test_translations_are_not_stale():
    """A translation records the hash of the BCS lesson it came from. When the package text changes,
    this fails until the English text is checked again."""
    for les in KB.lessons:
        assert I18N["lessons"][les.id]["source_hash"] == les.hash, les.id


def test_drills_dialogues_and_prompt_are_translated():
    assert I18N["coach_prompt"] and not BCS_LETTERS.search(I18N["coach_prompt"])
    scenarios = {s["id"]: s for p in KB.training_pairs for s in p["scenarios"]}
    assert set(I18N["drills"]) == set(scenarios)
    for sid, tr in I18N["drills"].items():
        assert len(tr["choices"]) == len(tr["feedback"]) == 3 and tr["question"] and tr["follow_up"]
        assert not BCS_LETTERS.search(" ".join([tr["question"], *tr["choices"], *tr["feedback"], tr["follow_up"]])), sid
    assert set(I18N["dialogues"]) == {d["id"] for d in KB.dialogues}


def test_no_test_question_is_copied_into_the_search_phrases():
    """Guards against tuning the index on the test sets: no added phrase may equal a whole test query."""
    queries = {coach_kb.normalize(e["query"]) for e in BCS_EVALS + EN_EVALS + HOLDOUT + HOLDOUT2}
    for les in KB.lessons:
        for p in les.phrases_en + les.phrases_sr:
            assert coach_kb.normalize(p) not in queries, (les.id, p)


# ---- retrieval: three separate checks -----------------------------------------

def test_retrieval_bcs_evals(capsys):
    t1, t3, misses = score(BCS_EVALS)
    with capsys.disabled():
        print(f"\nBCS evals (package): top-1 {t1}/20, top-3 {t3}/20")
    assert t3 == 20 and t1 >= 19, misses


def test_retrieval_english_evals(capsys):
    t1, t3, misses = score(EN_EVALS)
    with capsys.disabled():
        print(f"\nEnglish evals (user): top-1 {t1}/20, top-3 {t3}/20")
    assert t3 == 20 and t1 >= 15, misses


def test_retrieval_holdout(capsys):
    """Unseen questions, written before the translations and not used to tune the index. The floor is
    the measured result: it guards against regressions, it is not a target. QA round (stems, tower
    side, context words): sr 17/19 -> 18/22, en 19/25 -> 17/24 (two top-1 ties lost, one top-3)."""
    for lang, floor1, floor3 in (("sr", 18, 22), ("en", 17, 24)):
        items = [q for q in HOLDOUT if q["lang"] == lang]
        t1, t3, misses = score(items)
        with capsys.disabled():
            print(f"\nHoldout {lang} (unseen): top-1 {t1}/{len(items)}, top-3 {t3}/{len(items)}; misses {misses}")
        assert t1 >= floor1 and t3 >= floor3, (lang, misses)


def test_retrieval_holdout2_written_after_tuning(capsys):
    """Second unseen set, written after all tuning and never used to change the index. Its first
    run is the honest estimate for new player questions (keyword search, no embeddings).
    QA round: sr 10/11 -> 9/12, en 8/12 -> 9/12."""
    for lang, floor1, floor3 in (("sr", 9, 12), ("en", 9, 12)):
        items = [q for q in HOLDOUT2 if q["lang"] == lang]
        t1, t3, misses = score(items)
        with capsys.disabled():
            print(f"\nHoldout 2 {lang} (after tuning): top-1 {t1}/{len(items)}, top-3 {t3}/{len(items)}; misses {misses}")
        assert t1 >= floor1 and t3 >= floor3, (lang, misses)


def test_search_is_the_same_whatever_the_question_language():
    pairs = [("krađa kampova", "steal camps", "jungle"), ("razbiti freeze", "break the freeze", "top"),
             ("tiltujem", "I'm tilted", "mid"), ("odbrana baze", "defend base", "support")]
    for sr, en, role in pairs:
        a, b = coach_kb.search(sr, role), coach_kb.search(en, role)
        assert a and b and a[0].id == b[0].id, (sr, en, [x.id for x in a], [x.id for x in b])
    mixed = coach_kb.search("kako da break freeze na topu", "top")
    assert mixed and mixed[0].id == "LAN-10"
    assert coach_kb.search("best pancake recipe", "mid") == []


# ---- answers in the app's language -----------------------------------------------

def test_language_aliases():
    assert [coach_kb.to_lang(x) for x in ("sr", "bs", "HR", "me", "en", "en-US", "de", None, "")] == \
        ["sr", "sr", "sr", "sr", "en", "en", "sr", "sr", "sr"]


async def test_fallback_answer_is_in_the_app_language():
    q = "I only have 5 CS/min. Is my last hitting bad?"
    en = await coach_kb.answer(None, q, role="mid", lang="en")
    sr = await coach_kb.answer(None, q, role="mid", lang="sr")
    assert en.lang == "en" and "Exception:" in en.answer and not BCS_LETTERS.search(en.answer + en.drill)
    assert sr.lang == "sr" and "Izuzetak:" in sr.answer and en.lesson_id == sr.lesson_id
    assert all(c.lang == "en" for c in en.lessons)
    none_en = await coach_kb.answer(None, "best pancake recipe", role="mid", lang="en")
    assert none_en.question.startswith("To pick the right advice") and none_en.lessons == []


async def test_model_request_in_english_uses_english_prompt_lessons_and_example():
    llm = FakeLLM(lambda kw: {"lesson_id": kw["data"]["lessons"][0]["id"],
                              "text": "You back after the tower already killed the wave. Try an earlier reset.",
                              "question": ""})
    res = await coach_kb.answer(llm, "Imam samo 5 CS/min. Je li mi last hit loš?", role="adc", lang="en")
    call = llm.calls[0]
    assert I18N["coach_prompt"] in call["task"] and "answer in English" in call["task"]
    data = call["data"]
    assert set(data) >= {"question", "role", "phase", "lessons", "example"} and len(data["lessons"]) <= 3
    assert not BCS_LETTERS.search(json.dumps(data["lessons"], ensure_ascii=False))
    assert data["example"][0].startswith("I'm 9/2")
    assert res.source == "gemini" and res.lang == "en" and not BCS_LETTERS.search(res.drill)


def test_drills_and_recommendations_in_english():
    d = coach_kb.drills("top", lang="en")
    assert [x.id for x in d] == ["Q01", "Q02"] and d[0].lang == "en" and d[0].question.startswith("You're playing top")
    r = coach_kb.check_drill("Q01", 1, lang="en")
    assert r.correct and r.lang == "en" and r.feedback.startswith("A full crash") and r.lesson.lang == "en"
    assert coach_kb.check_drill("Q01", 1, lang="sr").feedback.startswith("Potpuni crash")
    rec = coach_kb.recommend(role="adc", categories=["farming"], progress=[], lang="en")
    assert rec[0].reason.startswith("A mistake that keeps coming back") and rec[0].lesson.lang == "en"


# ---- conversation context ---------------------------------------------------------

async def test_follow_up_keeps_the_original_question():
    first_q = "Imam samo 5 CS/min. Je li mi last hit loš?"
    first = await coach_kb.answer(None, first_q, role="adc")
    conv = coach_kb.remember(coach_kb.Conversation(id="a" * 32, question=first_q, role="adc"), first_q, first)
    assert conv.lesson_ids == [x.id for x in first.lessons]

    follow = "Last hit uglavnom pogađam, ali vraćam se kad je kula već ubila wave."
    found = {x.id for x in coach_kb.retrieve(follow, "adc", conversation=conv)}
    assert {"MEH-01", "LAN-12"} & found  # still about the CS question

    # a follow-up with nothing searchable keeps the original lessons
    assert [x.id for x in coach_kb.retrieve("da", "adc", conversation=conv)] == conv.lesson_ids

    llm = FakeLLM(None)
    res = await coach_kb.answer(llm, follow, role="adc", conversation=conv)
    data = llm.calls[0]["data"]
    assert data["prvo_pitanje"] == first_q and data["razgovor"][0]["igrac"] == first_q
    assert res.original_question == first_q and res.conversation_id == "a" * 32


def test_conversation_keeps_only_recent_turns():
    conv = coach_kb.Conversation(id="b" * 32, question="q0")
    for i in range(10):
        conv = coach_kb.remember(conv, f"q{i}", coach_kb.Answer(role=None, phase="review", answer=f"a{i}"))
    assert len(conv.turns) == conv.MAX_TURNS and conv.turns[-1].question == "q9" and conv.question == "q0"


# ---- API ---------------------------------------------------------------------------

async def test_api_language_and_follow_up(client):
    uid = await paid_user(client, "basic")
    h = auth(uid)
    r = await client.post("/api/v1/coach/ask", headers=h, json={
        "question": "I only have 5 CS/min. Is my last hitting bad?", "role": "MIDDLE", "lang": "en"})
    assert r.status_code == 200, r.text
    first = r.json()
    assert first["lang"] == "en" and first["conversation_id"] and "Exception:" in first["answer"]

    r = await client.post("/api/v1/coach/ask", headers=h, json={
        "question": "I mostly hit them, but I back when the tower already killed the wave.",
        "conversation_id": first["conversation_id"]})
    follow = r.json()
    assert r.status_code == 200 and follow["lang"] == "en" and follow["role"] == "mid"
    assert follow["original_question"] == "I only have 5 CS/min. Is my last hitting bad?"
    assert follow["conversation_id"] == first["conversation_id"]

    other = await paid_user(client)
    r = await client.post("/api/v1/coach/ask", headers=auth(other), json={
        "question": "and now?", "conversation_id": first["conversation_id"]})
    assert r.status_code == 404  # conversations are per player

    by_header = await client.post("/api/v1/coach/ask", headers={**h, "Accept-Language": "en-US,en;q=0.9"},
                                  json={"question": "how do I break a freeze", "role": "top"})
    assert by_header.json()["lang"] == "en"
    default = await client.post("/api/v1/coach/ask", headers=h, json={"question": "kako razbiti freeze", "role": "top"})
    assert default.json()["lang"] == "sr" and "Izuzetak:" in default.json()["answer"]

    h = auth(await paid_user(client, "premium"))  # training plans are Premium
    drills = (await client.get("/api/v1/coach/drills", params={"role": "adc", "lang": "en"}, headers=h)).json()
    assert drills[0]["lang"] == "en" and "answer_index" not in drills[0]
    res = (await client.post(f"/api/v1/coach/drills/{drills[0]['id']}/answer", json={"choice": 1, "lang": "en"},
                             headers=h)).json()
    assert res["lang"] == "en"
    rows = (await client.get("/api/v1/coach/training/progress", params={"lang": "en"}, headers=h)).json()
    assert rows and not BCS_LETTERS.search(rows[0]["tema"])
    card = (await client.get("/api/v1/coach/knowledge/lessons/LAN-10", params={"lang": "en"}, headers=h)).json()
    assert card["tema"] == "Breaking the enemy freeze"


@pytest.mark.parametrize("lang", ["sr", "en"])
async def test_api_no_hit_answer_is_localized(client, lang):
    uid = await paid_user(client)
    r = await client.post("/api/v1/coach/ask", headers=auth(uid),
                          json={"question": "recept za palačinke / pancake recipe", "lang": lang})
    body = r.json()
    assert body["lessons"] == [] and body["question"] == coach_kb.TEXTS[lang]["no_hit"]
