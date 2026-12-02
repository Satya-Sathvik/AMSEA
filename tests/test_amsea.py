"""Tests for the AMSEA framework itself:  pytest -q tests/"""
import ast
import asyncio
import os
import time

import pytest

os.environ["AMSEA_LLM"] = "off"  # deterministic offline engine for tests

from amsea.agents.review import PyAnalyzer, analyze_js  # noqa: E402
from amsea.agents.requirement import RequirementAnalysisAgent  # noqa: E402
from amsea.core.llm import LLM  # noqa: E402
from amsea.core.memory import SharedMemory  # noqa: E402
from amsea.core.scheduler import TaskScheduler  # noqa: E402
from amsea.orchestrator import Run  # noqa: E402


def srs_for(prompt, tmp_path):
    mem = SharedMemory("t", tmp_path)
    mem.write("prompt", prompt)
    RequirementAnalysisAgent(mem, LLM(), lambda *a, **k: None).run()
    return mem.read("requirements")


# ------------------------------------------------------------- requirement analysis
@pytest.mark.parametrize("prompt,domain", [
    ("movie ticket booking site", "movie"), ("online food delivery", "food"),
    ("hotel room reservation", "hotel"), ("library to borrow books", "library"),
    ("doctor appointment portal", "hospital"), ("todo list app", "task"),
    ("track my stamp collection", "generic"),
])
def test_domain_detection(prompt, domain, tmp_path):
    assert srs_for(prompt, tmp_path)["domain"] == domain


def test_booking_implies_no_double_booking_rule(tmp_path):
    srs = srs_for("cinema booking", tmp_path)
    assert any("over-booked" in r or "double" in r for r in srs["business_rules"])
    assert {r["category"] for r in srs["non_functional"]} >= {"Performance", "Security", "Scalability", "Usability"}


def test_project_name_from_prompt_and_ratings(tmp_path):
    srs = srs_for("A food ordering app called TastyHub with ratings", tmp_path)
    assert srs["project_name"] == "TastyHub"
    assert any(f["name"] == "rating" for f in srs["spec"]["entity"]["fields"])


# ------------------------------------------------------------- scheduler
class Sleeper:
    def __init__(self, aid, secs, log):
        self.agentId, self.secs, self.log = aid, secs, log

    async def executeTask(self):
        self.log.append(("start", self.agentId))
        await asyncio.sleep(self.secs)
        self.log.append(("end", self.agentId))
        return "ok"


def test_scheduler_respects_dependencies_and_runs_in_parallel():
    log = []
    s = TaskScheduler(lambda *a, **k: None)
    s.scheduleTask(Sleeper("a", 0.05, log))
    s.scheduleTask(Sleeper("b", 0.3, log), ["a"])
    s.scheduleTask(Sleeper("c", 0.3, log), ["a"])
    s.scheduleTask(Sleeper("d", 0.05, log), ["b", "c"])
    t0 = time.perf_counter()
    m = asyncio.run(s.dispatch())
    wall = time.perf_counter() - t0
    assert wall < 0.55, "b and c must overlap"
    assert log.index(("end", "a")) < log.index(("start", "b"))
    assert log[-1] == ("end", "d") and all(v == "done" for v in m["status"].values())


def test_scheduler_skips_dependents_of_failed_agent():
    class Boom(Sleeper):
        async def executeTask(self):
            raise RuntimeError("boom")
    s = TaskScheduler(lambda *a, **k: None)
    s.scheduleTask(Boom("a", 0, []))
    s.scheduleTask(Sleeper("b", 0, []), ["a"])
    m = asyncio.run(s.dispatch())
    assert m["status"] == {"a": "failed", "b": "failed"}


# ------------------------------------------------------------- code review
def review_py(src):
    a = PyAnalyzer("x.py", src)
    a.visit(ast.parse(src))
    return {(f["severity"], f["category"]) for f in a.findings}


def test_review_flags_sql_injection_and_secrets():
    found = review_py('API_KEY = "sk-123456"\n'
                      'def f(db, name):\n    db.execute(f"SELECT * FROM t WHERE n = \'{name}\'")\n'
                      '    eval(name)\n')
    assert ("high", "security") in found


def test_review_accepts_parameterised_sql():
    assert review_py('def f(db, n):\n    """ok"""\n    db.execute("SELECT * FROM t WHERE n = ?", (n,))\n') == set()


def test_review_flags_unescaped_innerhtml():
    out = analyze_js("i.html", "el.innerHTML = `<b>${user.name}</b>`;")
    assert any(f["severity"] == "medium" for f in out)


# ------------------------------------------------------------- end to end
def test_full_pipeline_produces_tested_reviewed_documented_app(tmp_path, monkeypatch):
    import amsea.orchestrator as orch
    monkeypatch.setattr(orch, "WORKSPACE", tmp_path)
    run = Run("Library management system where members borrow books")
    run.workdir = tmp_path / run.id
    run.memory.workdir = run.workdir
    m = asyncio.run(run.execute())
    mem = run.memory
    assert m["success"]
    assert m["wall_seconds"] < m["sequential_seconds"], "parallel build phase should overlap"
    tests = mem.read("testResults")
    assert tests["total"] >= 20 and tests["failed"] == 0 and tests["errors"] == 0
    assert mem.read("review")["verdict"] == "approved"
    app = run.workdir / "app"
    for f in ("backend/app.py", "index.html", "tests/test_app.py", "README.md", "docs/API.md", "docs/DEPLOYMENT.md"):
        assert (app / f).exists(), f
