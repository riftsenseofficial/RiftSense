"""Behaviour checks from the independent QA of PR #35: the coach's own clarifying question survives
across turns, a role switch never brings back a lesson of the old role, and regional locales resolve
the same way whether they come as a parameter or as a header. Rule answers only (no Gemini); the
model is a fake that records what it was sent."""

import pytest

from app.services import coach_kb
from tests.conftest import auth, paid_user


class FakeLLM:
    def __init__(self, answer):
        self.answer, self.calls = answer, []

    async def generate_json(self, **kw):
        self.calls.append(kw)
        return self.answer(kw) if callable(self.answer) else self.answer


def asks(text: str, question: str):
    """A fake model that answers with the first lesson it was sent and asks one question."""
    def reply(kw):
        data = kw["data"]
        lessons = data.get("lessons") or data.get("lekcije")
        return {"text": text, "question": question, "lesson_id": lessons[0]["id"]}
    return reply


# ---- clarification kept across turns ------------------------------------------------

@pytest.mark.parametrize("lang,first_q,reply,keys", [
    ("en", "How do I break the enemy freeze?", "Yes", ("conversation", "player", "coach", "coach_question")),
    ("en", "How do I break the enemy freeze?", "No", ("conversation", "player", "coach", "coach_question")),
    ("sr", "Kako da razbijem protivnički freeze?", "Da", ("razgovor", "igrac", "trener", "pitanje_trenera")),
    ("sr", "Kako da razbijem protivnički freeze?", "Ne", ("razgovor", "igrac", "trener", "pitanje_trenera")),
])
async def test_coach_question_is_in_the_next_request(lang, first_q, reply, keys):
    conv_key, player, coach, coach_q = keys
    clar = "Was their jungler visible?" if lang == "en" else "Je li njihov jungler bio viđen?"
    llm = FakeLLM(asks("I need one detail." if lang == "en" else "Treba mi jedan detalj.", clar))
    conv = coach_kb.Conversation(id="c" * 32, question=first_q, role="top", lang=lang)
    first = await coach_kb.answer(llm, first_q, role="top", lang=lang)
    assert first.source == "gemini" and first.question == clar and first.lessons
    conv = coach_kb.remember(conv, first_q, first)
    assert conv.turns[0].clarification == clar

    second = await coach_kb.answer(llm, reply, role="top", lang=lang, conversation=conv)
    turn = llm.calls[1]["data"][conv_key][-1]
    assert turn[player] == first_q and turn[coach_q] == clar and turn[coach] != clar
    assert second.lessons  # a bare yes/no stays on the original topic
    assert {x.id for x in second.lessons} <= {x.id for x in first.lessons} | {x.id for x in coach_kb.search(
        f"{first_q} {reply}", "top")}


def test_identical_answer_and_question_are_not_sent_twice():
    conv = coach_kb.Conversation(id="d" * 32, question="kako razbiti freeze", role="top")
    same = coach_kb.Answer(role="top", phase="review", answer="Je li jungler bio gore?", question="Je li jungler bio gore?")
    conv = coach_kb.remember(conv, "kako razbiti freeze", same)
    assert conv.turns[0].clarification is None
    _, data = coach_kb.build_request("da", coach_kb.search("kako razbiti freeze", "top"), role="top", phase="review",
                                     prior=[], kb=coach_kb.load(), conversation=conv)
    assert "pitanje_trenera" not in data["razgovor"][0]


def test_history_sent_to_the_model_is_the_last_three_turns():
    conv = coach_kb.Conversation(id="e" * 32, question="kako razbiti freeze", role="top")
    for i in range(5):
        conv = coach_kb.remember(conv, f"odgovor {i}", coach_kb.Answer(role="top", phase="review", answer=f"savjet {i}",
                                                                       question=f"pitanje {i}"))
    _, data = coach_kb.build_request("da", [], role="top", phase="review", prior=[], kb=coach_kb.load(),
                                     conversation=conv)
    assert [t["igrac"] for t in data["razgovor"]] == ["odgovor 2", "odgovor 3", "odgovor 4"]
    assert data["razgovor"][-1]["pitanje_trenera"] == "pitanje 4"


def test_conversations_stored_before_the_change_still_load():
    old = ('{"id": "' + "f" * 32 + '", "question": "q", "role": "adc", "phase": "review", "lang": "sr", '
           '"lesson_ids": ["ROL-07"], "turns": [{"question": "q", "answer": "a"}]}')
    conv = coach_kb.Conversation.model_validate_json(old)
    assert conv.turns[0].clarification is None


# ---- role switch --------------------------------------------------------------------

async def test_role_switch_never_brings_back_an_old_role_lesson():
    first = await coach_kb.answer(None, "kiting", role="adc")
    assert [x.id for x in first.lessons] == ["ROL-07"]
    conv = coach_kb.remember(coach_kb.Conversation(id="1" * 32, question="kiting", role="adc"), "kiting", first)

    switched = await coach_kb.answer(None, "da", role="support", conversation=conv)
    assert all("support" in coach_kb.load().by_id[x.id].uloge for x in switched.lessons)
    assert "ROL-07" not in {x.id for x in switched.lessons}
    assert not switched.lessons and switched.question == coach_kb.TEXTS["sr"]["no_hit"]  # asks instead of guessing

    # no explicit role: the conversation's role carries over and the topic stays
    kept = coach_kb.retrieve("da", "adc", conversation=conv)
    assert [x.id for x in kept] == ["ROL-07"]


async def test_api_role_switch_and_carry_over(client):
    h = auth(await paid_user(client))
    first = (await client.post("/api/v1/coach/ask", headers=h, json={"question": "kiting", "role": "BOTTOM"})).json()
    assert [x["id"] for x in first["lessons"]] == ["ROL-07"]
    cid = first["conversation_id"]
    carry = (await client.post("/api/v1/coach/ask", headers=h, json={"question": "da", "conversation_id": cid})).json()
    assert carry["role"] == "adc" and [x["id"] for x in carry["lessons"]] == ["ROL-07"]
    switched = (await client.post("/api/v1/coach/ask", headers=h,
                                  json={"question": "da", "role": "UTILITY", "conversation_id": cid})).json()
    assert switched["role"] == "support" and "ROL-07" not in [x["id"] for x in switched["lessons"]]


# ---- locales ------------------------------------------------------------------------

@pytest.mark.parametrize("raw,want", [
    ("en", "en"), ("en-CA", "en"), ("en_AU", "en"), ("EN-gb", "en"), ("sr-Latn", "sr"), ("sr_Latn_ME", "sr"),
    ("bs-BA", "sr"), ("hr", "sr"), ("cnr", "sr"), (None, None), ("", None), ("de-DE", None), ("fr", None),
])
def test_resolve_lang(raw, want):
    assert coach_kb.resolve_lang(raw) == want
    assert coach_kb.to_lang(raw) == (want or "sr")  # BCS stays the default


@pytest.mark.parametrize("lang,header,want", [
    ("en-CA", None, "en"),
    (None, "en-CA", "en"),
    ("en_AU", None, "en"),
    (None, "en-AU,en;q=0.9", "en"),
    ("sr-Latn", None, "sr"),
    (None, "sr-Latn-ME,sr;q=0.9", "sr"),
    (None, "de-DE,de;q=0.9,en;q=0.8", "en"),  # first supported language in the header
    ("sr-Latn", "en-CA", "sr"),  # the player's explicit choice wins over the header
    ("en-CA", "sr-Latn", "en"),
    (None, None, "sr"),
    (None, "fr-FR", "sr"),
])
async def test_api_locale(client, lang, header, want):
    h = auth(await paid_user(client))
    if header:
        h["Accept-Language"] = header
    body = {"question": "kako razbiti freeze / how do I break a freeze", "role": "top"}
    if lang:
        body["lang"] = lang
    r = await client.post("/api/v1/coach/ask", headers=h, json=body)
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["lang"] == want and out["source"] == "rules"
    assert ("Exception:" if want == "en" else "Izuzetak:") in out["answer"]
    card = (await client.get("/api/v1/coach/knowledge/lessons/LAN-10", headers=h,
                             params={"lang": lang} if lang else None)).json()
    assert card["lang"] == want


# ---- API with a fake model: context and language ----------------------------------

async def test_api_fake_model_keeps_context_and_language(app, client):
    llm = FakeLLM(asks("I need one detail.", "Was their jungler visible?"))
    app.state.llm = llm
    try:
        h = auth(await paid_user(client))
        q = "How do I break the enemy freeze?"
        first = (await client.post("/api/v1/coach/ask", headers=h,
                                   json={"question": q, "role": "top", "lang": "en-CA"})).json()
        assert first["source"] == "gemini" and first["lang"] == "en" and first["question"] == "Was their jungler visible?"
        second = (await client.post("/api/v1/coach/ask", headers=h,
                                    json={"question": "Yes", "conversation_id": first["conversation_id"]})).json()
        sent = llm.calls[1]["data"]
        assert sent["original_question"] == q and sent["conversation"][-1] == {
            "player": q, "coach": "I need one detail.", "coach_question": "Was their jungler visible?"}
        assert sent["question"] == "Yes" and second["original_question"] == q and second["lang"] == "en"
        assert "lekcije" not in sent and len(sent["lessons"]) <= 3
    finally:
        app.state.llm = None


# ---- reviewed text corrections --------------------------------------------------

import json  # noqa: E402
import shutil  # noqa: E402
from pathlib import Path  # noqa: E402

from scripts import apply_lol_coach_corrections as corrector  # noqa: E402
from scripts import import_lol_coach as importer  # noqa: E402

CORRECTIONS = Path(corrector.__file__).parent / "corrections" / "lol_coach_v1_2026-12-18.json"


def test_corrections_are_applied_and_hashes_are_current():
    spec = json.loads(CORRECTIONS.read_text(encoding="utf-8"))
    kb = coach_kb.load()
    mak09 = kb.by_id["MAK-09"]
    assert "protivnički waveovi" in mak09.izuzetak and mak09.version == spec["record_version"]
    assert mak09.hash == importer.content_hash(next(
        r["lesson"] for r in json.loads((coach_kb.DATA / "lessons.json").read_text(encoding="utf-8"))["records"]
        if r["lesson"]["id"] == "MAK-09"))
    assert mak09.en.izuzetak.startswith("If there's no vision or enemy waves")
    report, files = corrector.apply(spec, coach_kb.DATA)
    assert not files and len(report["already"]) == len(spec["changes"])  # committed data is already corrected


def test_corrections_flag_a_conflict_and_write_nothing(tmp_path):
    shutil.copytree(coach_kb.DATA, tmp_path / "data")
    spec = json.loads(CORRECTIONS.read_text(encoding="utf-8"))
    for ch in spec["changes"]:  # put the original 1.0.0 text back
        ch["before"], ch["after"] = ch["after"], ch["before"]
    spec["record_version"] = "1.0.0"
    path = tmp_path / "revert.json"
    path.write_text(json.dumps(spec, ensure_ascii=False), encoding="utf-8")
    assert corrector.main([str(path), "--data-dir", str(tmp_path / "data")]) == 0
    original = (tmp_path / "data" / "lessons.json").read_text(encoding="utf-8")
    assert "vaši waveovi već ugrožavaju vlastitu bazu" in original

    # someone hand-edited MAP-06 meanwhile: the reviewed set no longer matches -> nothing is written
    i18n = json.loads((tmp_path / "data" / "i18n.en.json").read_text(encoding="utf-8"))
    i18n["lessons"]["MAP-06"]["signal"] = "Hand edited."
    (tmp_path / "data" / "i18n.en.json").write_text(json.dumps(i18n, ensure_ascii=False), encoding="utf-8")
    assert corrector.main([str(CORRECTIONS), "--data-dir", str(tmp_path / "data")]) == 2
    assert (tmp_path / "data" / "lessons.json").read_text(encoding="utf-8") == original
    assert json.loads((tmp_path / "data" / "i18n.en.json").read_text(encoding="utf-8"))["lessons"]["MAP-06"][
        "signal"] == "Hand edited."


def test_reimporting_the_original_package_keeps_the_corrected_lesson(tmp_path):
    shutil.copytree(coach_kb.DATA, tmp_path / "data")
    spec = json.loads(CORRECTIONS.read_text(encoding="utf-8"))
    before = next(c["before"] for c in spec["changes"] if c["id"] == "MAK-09" and c["language"] == "sr")
    raw = json.loads((coach_kb.DATA / "lessons.json").read_text(encoding="utf-8"))
    # the package exactly as uploaded (1.0.0): MAK-09 with its original text
    lessons = [r["lesson"] | ({"izuzetak": before} if r["lesson"]["id"] == "MAK-09" else {}) for r in raw["records"]]
    coach = json.loads((coach_kb.DATA / "coach.json").read_text(encoding="utf-8"))
    pack = {"manifest": {"namespace": "lol-coach-sr", "version": "1.0.0", "language": "BCS-Latn",
                         "counts": {"lessons": 80}},
            "coach_prompt": coach["coach_prompt"], "lessons": lessons, "dialogues": coach["dialogues"],
            "training_pairs": coach["training_pairs"],
            "evals": json.loads((Path(__file__).parent / "data" / "lol_coach_v1_evals.json").read_text(
                encoding="utf-8"))["evals"]}
    pkg = tmp_path / "pack.json"
    pkg.write_text(json.dumps(pack, ensure_ascii=False), encoding="utf-8")
    assert importer.main([str(pkg), "--data-dir", str(tmp_path / "data"), "--evals", str(tmp_path / "e.json")]) == 2
    kept = (tmp_path / "data" / "lessons.json").read_text(encoding="utf-8")
    assert kept == (coach_kb.DATA / "lessons.json").read_text(encoding="utf-8")  # corrected text and hash kept


# ---- weak matches ask instead of guessing ---------------------------------------

SITUATIONS = json.loads((Path(__file__).parent / "data" / "lol_coach_v1_situations.json").read_text(
    encoding="utf-8"))["questions"]


def _gated(items):
    ok = asked = false_confident = 0
    for e in items:
        found, sure = coach_kb.confident_search(e["query"], e["role"])  # only query and role
        exp = set(e["expected_any"])
        if not found:
            ok += not exp
        elif not sure:
            asked += 1
        elif exp & {x.id for x in found}:
            ok += 1
        else:
            false_confident += 1
    return ok, asked, false_confident


def test_situations_regression_set(capsys):
    """The QA's 15 paired situations (regression set since this round; QA baseline: false confident
    answers sr 3, en 7). Floors are measured results, not targets."""
    for lang, floor_ok, max_fc in (("sr", 4, 2), ("en", 6, 4)):
        items = [q for q in SITUATIONS if q["lang"] == lang]
        ok, asked, fc = _gated(items)
        with capsys.disabled():
            print(f"\nSituations {lang}: confident right {ok}/15, asked {asked}, false confident {fc}")
        assert ok >= floor_ok and fc <= max_fc


async def test_weak_match_asks_a_targeted_question_without_calling_the_model():
    q = "kad pushujem wave"
    found, sure = coach_kb.confident_search(q, "mid")
    assert found and not sure
    llm = FakeLLM(asks("x", "y"))
    res = await coach_kb.answer(llm, q, role="mid", lang="en")
    assert not llm.calls and res.confident is False and res.lesson_id is None
    assert res.question.startswith("I'm not sure which situation you mean") and res.lessons
    for c in res.lessons:
        assert f"«{c.tema}»" in res.question
    strong = await coach_kb.answer(None, "kako razbiti freeze", role="top")
    assert strong.confident and strong.lesson_id
