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
