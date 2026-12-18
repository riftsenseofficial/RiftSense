"""LoL Coach v1 knowledge base: import, retrieval, answers, drills, progress and the package's 20 evals."""

import json
import shutil
from pathlib import Path

import pytest

from app.services import coach_kb
from scripts import import_lol_coach as importer
from tests.conftest import auth, paid_user, register

EVALS = json.loads((Path(__file__).parent / "data" / "lol_coach_v1_evals.json").read_text(encoding="utf-8"))["evals"]
KB = coach_kb.load()
PACKAGE_FIELDS = {"id", "oblast", "tema", "uloge", "nivo", "signal", "savjet", "izuzetak", "vjezba", "mjera",
                  "kljucne_fraze"}


class FakeLLM:
    def __init__(self, answer):
        self.answer, self.calls = answer, []

    async def generate_json(self, **kw):
        self.calls.append(kw)
        return self.answer(kw) if callable(self.answer) else self.answer


# ---- the imported data ------------------------------------------------------

def test_all_80_lessons_loaded_once_with_versioned_keys():
    assert len(KB.lessons) == 80
    assert len({les.id for les in KB.lessons}) == 80
    assert all(les.key == f"lol-coach-sr:{les.id}" and les.version in ("1.0.0", "1.0.1") for les in KB.lessons)
    assert {r for les in KB.lessons for r in les.uloge} == set(coach_kb.APP_ROLE)
    assert {les.nivo for les in KB.lessons} == {"osnove", "napredno"}
    assert all(les.izuzetak and les.vjezba and les.mjera and les.signal for les in KB.lessons)


def test_evals_and_dev_instructions_are_never_in_the_app_data():
    app_data = "".join(p.read_text(encoding="utf-8") for p in coach_kb.DATA.glob("*.json"))
    assert "integration_instructions" not in app_data and "expected_any" not in app_data
    for ev in EVALS:
        assert ev["expect"] not in app_data and ev["avoid"] not in app_data and ev["query"] not in app_data


def test_diacritics_survive_import():
    text = " ".join(les.savjet + les.tema + les.signal for les in KB.lessons)
    for ch in "čćšžđ":
        assert ch in text
    assert "\ufffd" not in text


# ---- import script -----------------------------------------------------------

def _pack() -> dict:
    """Rebuild the package shape from the imported files (the original upload is not in the repo)."""
    coach = json.loads((coach_kb.DATA / "coach.json").read_text(encoding="utf-8"))
    return {"manifest": {"namespace": "lol-coach-sr", "version": "1.0.0", "language": "BCS-Latn", "counts": {"lessons": 80}},
            "coach_prompt": coach["coach_prompt"], "lessons": [
                les.model_dump(include=PACKAGE_FIELDS) for les in KB.lessons],
            "dialogues": coach["dialogues"], "training_pairs": coach["training_pairs"], "evals": EVALS}


def test_reimport_is_a_no_op_and_conflicts_keep_existing_text(tmp_path):
    pkg = tmp_path / "pack.json"
    pkg.write_text(json.dumps(_pack(), ensure_ascii=False), encoding="utf-8")
    data, evals = tmp_path / "data", tmp_path / "evals.json"
    args = [str(pkg), "--data-dir", str(data), "--evals", str(evals)]
    assert importer.main(args) == 0
    first = (data / "lessons.json").read_text(encoding="utf-8")
    assert importer.main(args) == 0  # same package again: nothing changes, no duplicates
    assert (data / "lessons.json").read_text(encoding="utf-8") == first
    assert len(json.loads(first)["records"]) == 80

    # a hand edit in the knowledge base, then the package is imported again
    stored = json.loads(first)
    stored["records"][0]["lesson"]["savjet"] = "Ručno ispravljen tekst."
    (data / "lessons.json").write_text(json.dumps(stored, ensure_ascii=False), encoding="utf-8")
    assert importer.main(args) == 2  # conflict reported
    kept = json.loads((data / "lessons.json").read_text(encoding="utf-8"))
    assert kept["records"][0]["lesson"]["savjet"] == "Ručno ispravljen tekst."
    assert len(kept["records"]) == 80
    assert importer.main(args + ["--replace-conflicts"]) == 0
    assert (data / "lessons.json").read_text(encoding="utf-8").count('"key"') == 80


def test_import_rejects_a_package_with_duplicate_ids(tmp_path):
    pack = _pack()
    pack["lessons"].append(dict(pack["lessons"][0]))
    pkg = tmp_path / "bad.json"
    pkg.write_text(json.dumps(pack, ensure_ascii=False), encoding="utf-8")
    assert importer.main([str(pkg), "--data-dir", str(tmp_path / "d"), "--evals", str(tmp_path / "e.json")]) == 1
    assert not (tmp_path / "d").exists()


def test_committed_data_matches_a_fresh_import(tmp_path):
    shutil.copytree(coach_kb.DATA, tmp_path / "data")
    pkg = tmp_path / "pack.json"
    pkg.write_text(json.dumps(_pack(), ensure_ascii=False), encoding="utf-8")
    assert importer.main([str(pkg), "--data-dir", str(tmp_path / "data"), "--evals", str(tmp_path / "e.json")]) == 0
    assert (tmp_path / "data" / "lessons.json").read_text(encoding="utf-8") == \
        (coach_kb.DATA / "lessons.json").read_text(encoding="utf-8")


# ---- retrieval -------------------------------------------------------------

def test_search_edge_cases():
    assert coach_kb.search("", "top") == []
    assert coach_kb.search("recept za tiramisu", "mid") == []
    assert coach_kb.search("nesto", "nepoznata") == []
    assert all(x.id != "MAP-14" for x in coach_kb.search("smite timing", "support"))
    assert any(x.id == "MAP-03" for x in coach_kb.search("pratiti junglera", "middle"))
    assert coach_kb.search("povratak u bazu", "adc") == coach_kb.search("povratak u bazu", "BOTTOM")
    assert coach_kb.search("odbrana baze", "mid") == coach_kb.search("ODBRANA BAZE", "MIDDLE")
    assert coach_kb.search("kradja kampova", "jg") == coach_kb.search("krađa kampova", "JUNGLE")


def test_role_filter_changes_results():
    q = "gubim farm i low cs"
    by_role = {r: coach_kb.search(q, r) for r in ("top", "mid", "adc")}  # laners farm waves
    for role, found in by_role.items():
        assert 1 <= len(found) <= 3
        assert all(role in les.uloge for les in found)
    smite = {r: [x.id for x in coach_kb.search("smite i krađa kampova", r)] for r in ("jungle", "support")}
    assert smite["jungle"] and smite["jungle"] != smite["support"]


@pytest.mark.parametrize("ev", EVALS, ids=[e["id"] for e in EVALS])
def test_eval_retrieval_top3(ev):
    found = coach_kb.search(ev["query"], ev["role"])  # only query and role, as the package requires
    assert len(found) <= 3 and all(ev["role"] in x.uloge for x in found)
    assert set(ev["expected_any"]) & {x.id for x in found}, (ev["id"], [x.id for x in found])


def test_eval_retrieval_summary(capsys):
    top1 = sum(bool(f) and f[0].id in e["expected_any"] for e in EVALS
               for f in [coach_kb.search(e["query"], e["role"])])
    top3 = sum(bool(set(e["expected_any"]) & {x.id for x in coach_kb.search(e["query"], e["role"])}) for e in EVALS)
    with capsys.disabled():
        print(f"\nLoL Coach v1 evals: top-1 {top1}/{len(EVALS)}, top-3 {top3}/{len(EVALS)}")
    assert top3 == len(EVALS) and top1 >= 19


# ---- answers ---------------------------------------------------------------

async def test_rules_answer_without_model_and_no_hit_asks_one_question():
    res = await coach_kb.answer(None, "Imam samo 5 CS/min. Je li mi last hit loš?", role="BOTTOM")
    assert res.source == "rules" and {"MEH-01", "LAN-12"} & {x.id for x in res.lessons}
    assert res.drill and res.measure and len(res.lessons) <= 3
    none = await coach_kb.answer(None, "recept za tiramisu", role="mid")
    assert none.lessons == [] and none.question and none.lesson_id is None


async def test_model_gets_only_matched_lessons_never_the_whole_base():
    llm = FakeLLM(lambda kw: {"lesson_id": kw["data"]["lekcije"][0]["id"],
                              "text": "Vraćaš se kad je kula već uzela wave. Probaj raniji reset.", "question": ""})
    res = await coach_kb.answer(llm, "Imam samo 5 CS/min. Je li mi last hit loš?", role="adc", phase="review")
    data = llm.calls[0]["data"]
    assert 1 <= len(data["lekcije"]) <= 3 and data["uloga"] == "adc" and data["faza"] == "review"
    assert len(json.dumps(data, ensure_ascii=False)) < 6000  # whole base is ~100 KB
    assert "kljucne_fraze" not in data["lekcije"][0]
    assert KB.coach_prompt in llm.calls[0]["task"]
    assert all(ev["expect"] not in json.dumps(llm.calls[0], ensure_ascii=False) for ev in EVALS)
    assert res.source == "gemini" and res.lesson_id == data["lekcije"][0]["id"] and res.drill


async def test_model_answer_is_rejected_for_unknown_lesson_or_invented_numbers():
    q = "Imam samo 5 CS/min. Je li mi last hit loš?"
    bad_id = FakeLLM({"lesson_id": "XYZ-99", "text": "Savjet.", "question": ""})
    assert (await coach_kb.answer(bad_id, q, role="adc")).source == "rules"
    bad_num = FakeLLM(lambda kw: {"lesson_id": kw["data"]["lekcije"][0]["id"],
                                  "text": "Cilj je 87 CS do 10. minute.", "question": ""})
    assert (await coach_kb.answer(bad_num, q, role="adc")).source == "rules"
    broken = FakeLLM(None)
    assert (await coach_kb.answer(broken, q, role="adc")).source == "rules"


async def test_previous_task_goes_to_the_model_only_for_matched_lessons():
    found = coach_kb.search("Imam samo 5 CS/min. Je li mi last hit loš?", "adc")
    prior = [coach_kb.PriorTask(lesson_id=found[0].id, source="self_report", successes=2, opportunities=3, rate=0.6667),
             coach_kb.PriorTask(lesson_id="PLN-01", source="self_report", successes=1, opportunities=1, rate=1.0)]
    llm = FakeLLM(None)
    await coach_kb.answer(llm, "Imam samo 5 CS/min. Je li mi last hit loš?", role="adc", prior=prior)
    tasks = llm.calls[0]["data"]["prethodni_zadatak"]
    assert [t["lesson_id"] for t in tasks] == [found[0].id]


# ---- recommendations, drills ------------------------------------------------

def test_recommend_follows_recurring_mistakes_and_skips_mastered():
    recs = coach_kb.recommend(role="adc", categories=["farming", "deaths"], progress=[])
    assert recs and recs[0].category == "farming" and all("adc" in KB.by_id[r.lesson.id].uloge for r in recs)
    done = coach_kb.PriorTask(lesson_id=recs[0].lesson.id, source="review", successes=3, opportunities=3, rate=1.0)
    again = coach_kb.recommend(role="adc", categories=["farming"], progress=[done])
    assert again and again[0].lesson.id != recs[0].lesson.id
    quiz_only = coach_kb.PriorTask(lesson_id=recs[0].lesson.id, source="quiz", successes=5, opportunities=5, rate=1.0)
    assert coach_kb.recommend(role="adc", categories=["farming"], progress=[quiz_only])[0].lesson.id == recs[0].lesson.id
    starter = coach_kb.recommend(role="support", categories=[], progress=[])
    assert starter and all(r.lesson.nivo == "osnove" for r in starter)


def test_drills_hide_the_key_and_check_answers():
    all_drills = coach_kb.drills()
    assert len(all_drills) == 10 and len(coach_kb.drills("TOP")) == 2
    assert "answer_index" not in all_drills[0].model_dump() and "feedback" not in all_drills[0].model_dump()
    ok = coach_kb.check_drill("Q01", 1)
    assert ok.correct and ok.next_id == "Q02" and ok.lesson.id == "LAN-08" and ok.follow_up
    wrong = coach_kb.check_drill("Q02", 1)
    assert not wrong.correct and wrong.answer_index == 0 and wrong.feedback != wrong.best and wrong.next_id is None
    assert coach_kb.check_drill("Q99", 0) is None and coach_kb.rate(0, 0) is None


# ---- API -------------------------------------------------------------------

async def test_routes_are_behind_the_paywall(client):
    uid = await register(client)
    r = await client.post("/api/v1/coach/ask", json={"question": "gubim farm"}, headers=auth(uid))
    assert r.status_code == 402
    assert (await client.get("/api/v1/coach/drills")).status_code == 401


async def test_ask_search_and_role_validation(client):
    uid = await paid_user(client, "basic")
    r = await client.post("/api/v1/coach/ask", headers=auth(uid), json={
        "question": "Last hit uglavnom pogađam, ali vraćam se kad je kula već ubila wave.", "role": "BOTTOM"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["role"] == "adc" and body["lesson_id"] and body["source"] == "rules" and len(body["lessons"]) <= 3
    s = await client.get("/api/v1/coach/knowledge/search", params={"q": "krađa kampova", "role": "jg"}, headers=auth(uid))
    assert s.status_code == 200 and s.json()
    assert (await client.get("/api/v1/coach/knowledge/search", params={"q": "farm", "role": "goalie"},
                             headers=auth(uid))).status_code == 422
    assert (await client.get("/api/v1/coach/knowledge/lessons/lan-08", headers=auth(uid))).json()["id"] == "LAN-08"


async def test_drill_answers_and_game_progress_are_kept_apart(client):
    uid = await paid_user(client)
    h = auth(uid)
    drills = (await client.get("/api/v1/coach/drills", params={"role": "top"}, headers=h)).json()
    assert [d["id"] for d in drills] == ["Q01", "Q02"] and "answer_index" not in drills[0]
    r = await client.post("/api/v1/coach/drills/Q01/answer", json={"choice": 1}, headers=h)
    assert r.status_code == 200 and r.json()["correct"] is True
    await client.post("/api/v1/coach/drills/Q02/answer", json={"choice": 2}, headers=h)
    assert (await client.post("/api/v1/coach/drills/Q01/answer", json={"choice": 3}, headers=h)).status_code == 422

    await client.post("/api/v1/coach/training/progress", headers=h,
                      json={"lesson_id": "LAN-08", "successes": 2, "opportunities": 3})
    rows = (await client.post("/api/v1/coach/training/progress", headers=h,
                              json={"lesson_id": "LAN-08", "successes": 1, "opportunities": 1})).json()
    by = {(x["criterion"], x["source"]): x for x in rows if x["lesson_id"] == "LAN-08"}
    assert by[("quiz", "quiz")]["successes"] == 1 and by[("quiz", "quiz")]["opportunities"] == 2
    assert by[("mjera", "self_report")]["successes"] == 3 and by[("mjera", "self_report")]["opportunities"] == 4
    assert by[("mjera", "self_report")]["rate"] == 0.75 and by[("mjera", "self_report")]["measure"]

    none = (await client.post("/api/v1/coach/training/progress", headers=h,
                              json={"lesson_id": "PLN-01", "successes": 0, "opportunities": 0, "source": "review"})).json()
    assert next(x for x in none if x["lesson_id"] == "PLN-01")["rate"] is None  # "bez prilike"
    assert (await client.post("/api/v1/coach/training/progress", headers=h,
                              json={"lesson_id": "PLN-01", "successes": 2, "opportunities": 1})).status_code == 422
    assert (await client.post("/api/v1/coach/training/progress", headers=h,
                              json={"lesson_id": "XXX-01", "successes": 0, "opportunities": 0})).status_code == 404

    other = await paid_user(client)
    assert (await client.get("/api/v1/coach/training/progress", headers=auth(other))).json() == []
    rec = (await client.get("/api/v1/coach/knowledge/recommend", params={"role": "TOP"}, headers=h)).json()
    assert rec and all(r["lesson"]["id"] for r in rec)
    assert (await client.delete("/api/v1/coach/training/progress", headers=h)).status_code == 204
    assert (await client.get("/api/v1/coach/training/progress", headers=h)).json() == []


async def test_recommend_uses_coach_memory(client):
    uid = await paid_user(client)
    h = auth(uid)
    for _ in range(2):
        await client.post("/api/v1/coach/memory/mistakes", headers=h,
                          json={"text": "Propušteni minioni dok sam bio u bazi", "category": "farming"})
    rec = (await client.get("/api/v1/coach/knowledge/recommend", params={"role": "adc"}, headers=h)).json()
    assert rec[0]["category"] == "farming"


async def test_switch_off_removes_the_routes(settings, http_client):
    from fakeredis import FakeAsyncRedis
    from httpx import ASGITransport, AsyncClient
    from qdrant_client import AsyncQdrantClient

    from app.main import create_app

    off = create_app(settings.model_copy(update={"lol_coach_kb_enabled": False}),
                     redis=FakeAsyncRedis(decode_responses=True), qdrant=AsyncQdrantClient(location=":memory:"),
                     http=http_client)
    async with off.router.lifespan_context(off):
        async with AsyncClient(transport=ASGITransport(app=off), base_url="http://test") as c:
            uid = await paid_user(c)
            assert (await c.get("/api/v1/coach/drills", headers=auth(uid))).status_code == 404
            assert (await c.post("/api/v1/coach/ask", json={"question": "farm"}, headers=auth(uid))).status_code == 404
            assert (await c.get("/api/v1/coach/lessons", headers=auth(uid))).status_code == 200  # old coach unchanged
