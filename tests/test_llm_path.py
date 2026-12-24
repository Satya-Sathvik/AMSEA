"""Tests for the LLM-backed agent core, using a deterministic fake model:  pytest -q tests/"""
import asyncio
import copy
import json
import os

import pytest

os.environ["AMSEA_LLM"] = "off"

from amsea.agents.base import Agent  # noqa: E402
from amsea.core.memory import SharedMemory  # noqa: E402
from amsea.engine.normalize import check_validator, normalize_model  # noqa: E402
from amsea.orchestrator import Run  # noqa: E402


class FakeLLM:
    """Stands in for Ollama: canned JSON per reasoning step, recorded in a trace like the real client."""

    def __init__(self, answers, mode="required", available=True):
        self.answers, self.mode, self.available = answers, mode, available
        self.model, self.where, self.trace = "fake-llm", "test", []
        self.on_event = lambda *a, **k: None

    def unavailable_reason(self):
        return "fake LLM is offline"

    def describe(self):
        return f"{self.model} · {self.where}"

    def status(self):
        return {"mode": self.mode, "available": self.available, "describe": self.describe()}

    def stats(self):
        return {"calls": len(self.trace), "accepted": sum(c["status"] == "accepted" for c in self.trace),
                "rejected": 0, "errors": 0, "prompt_tokens": 0, "output_tokens": 0, "tokens_per_s": 0,
                "llm_seconds": 0, "model": self.model, "where": self.where, "mode": self.mode}

    def chat(self, *, system, user, schema=None, max_tokens=0, temperature=0, agent="", purpose=""):
        ans = self.answers[purpose]
        if isinstance(ans, list):                       # successive answers, for retry tests
            ans = ans.pop(0) if len(ans) > 1 else ans[0]
        rec = {"id": str(len(self.trace)), "agent": agent, "purpose": purpose, "model": self.model,
               "where": self.where, "system": system, "user": user,
               "response": ans if isinstance(ans, str) else json.dumps(ans), "status": "received",
               "error": None, "prompt_tokens": 1, "output_tokens": 1, "seconds": 0.0, "tokens_per_s": 0.0}
        self.trace.append(rec)
        return rec


def test_normalize_model_repairs_messy_llm_output():
    spec = normalize_model({
        "app_name": "cine book", "emoji": "🎬 Movies", "tagline": "x", "hero_title": "y",
        "primary_color": "#ffffff", "accent_color": "blue", "dark_theme": True,
        "customer_role": "viewer", "admin_role": "manager", "has_transaction": True,
        "entity": {"name": "movie_ticket_bookings", "plural": "", "title_field": "nope", "category_field": "",
                   "price_field": "cost", "capacity_field": "",
                   "fields": [{"name": "id", "type": "int", "label": "Id"},
                              {"name": "user_id", "type": "int", "label": "User"},
                              {"name": "Movie Title", "type": "str", "label": "Title"},
                              {"name": "order", "type": "str", "label": "Order"},
                              {"name": "cost", "type": "int", "label": "Cost"},
                              {"name": "class", "type": "weird", "label": "Class"}]},
        "transaction": {"name": "Bookings", "plural": "bookings", "action_verb": "Book", "quantity_label": "Seats",
                        "extra_fields": [{"name": "status", "type": "str", "label": "Status"}]}}, None, None)
    ent = spec["entity"]
    names = [f["name"] for f in ent["fields"]]
    assert "id" not in names and "user_id" not in names              # ids / foreign keys dropped
    assert "order_value" in names and "class_value" in names         # SQL / Python keywords renamed
    assert ent["title"] == "movie_title"
    assert ent["price"] == "cost" and next(f for f in ent["fields"] if f["name"] == "cost")["type"] == "float"
    assert ent["capacity"] == "available_units"                      # a transaction needs a capacity field
    assert spec["transaction"]["name"] == "Booking" and spec["transaction"]["extra"] == []
    assert spec["emoji"] == "🎬" and spec["theme"]["primary"] == "#2563eb"
    assert spec["name"] == "CineBook" and ent["name"] == "MovieTicketBooking"


GOOD_RULES = ("def validate_show(data):\n    errors = []\n    p = data.get('price')\n"
              "    if p is not None and p > 500:\n        errors.append('Price must be at most 500')\n    return errors")


def test_llm_code_checker_accepts_safe_code_and_rejects_unsafe_or_wrong_code():
    valid = [{"title": "A", "price": 10.0}]
    probes = [{"title": "A", "price": None}]
    assert "def validate_show" in check_validator(GOOD_RULES, "validate_show", valid, probes)
    with pytest.raises(ValueError, match="not allowed"):
        check_validator("import os\ndef f(data):\n    return []", "validate_show", valid, probes)
    with pytest.raises(ValueError, match="raised"):          # crashes on an optional None value
        check_validator("def f(data):\n    return [] if data['price'] > 1 else []", "validate_show", valid, probes)
    with pytest.raises(ValueError, match="VALID record"):    # rejects data that is valid
        check_validator("def f(data):\n    return ['no']", "validate_show", valid, probes)
    with pytest.raises(ValueError, match="syntax error"):
        check_validator("def f(data) return []", "validate_show", valid, probes)


class _Probe(Agent):
    agentId = "probe"


def test_think_required_mode_fails_without_llm_and_auto_mode_falls_back(tmp_path):
    for mode, expect_error in (("required", True), ("auto", False)):
        mem = SharedMemory("t", tmp_path)
        agent = _Probe(mem, FakeLLM({}, mode=mode, available=False), lambda *a, **k: None)

        def call():
            return agent.think("step", "task", {}, {}, "{}", normalize=lambda d: d, fallback=lambda: "offline")
        if expect_error:
            with pytest.raises(RuntimeError, match="no valid answer from a real LLM"):
                call()
        else:
            assert call() == "offline" and mem.read("provenance")[0]["source"] == "offline"


def test_think_feeds_validation_errors_back_and_retries(tmp_path):
    llm = FakeLLM({"step": [{"x": 0}, {"x": 5}]})
    agent = _Probe(SharedMemory("t", tmp_path), llm, lambda *a, **k: None)

    def normalize(d):
        if d["x"] < 1:
            raise ValueError("x must be positive")
        return d["x"]
    assert agent.think("step", "task", {}, {}, "{}", normalize=normalize) == 5
    assert [c["status"] for c in llm.trace] == ["rejected", "accepted"]
    assert "x must be positive" in llm.trace[1]["user"]          # the error was shown to the model


FAKE_ANSWERS = {
    "data model": {"app_name": "TestFlix", "emoji": "🎬", "tagline": "Movies near you", "hero_title": "Now showing",
                   "primary_color": "#aa2233", "accent_color": "#332288", "dark_theme": True,
                   "customer_role": "viewer", "admin_role": "manager", "has_transaction": True,
                   "entity": {"name": "Show", "plural": "shows", "title_field": "title", "category_field": "genre",
                              "price_field": "price", "capacity_field": "seats_left",
                              "fields": [{"name": "title", "type": "str", "label": "Title"},
                                         {"name": "genre", "type": "str", "label": "Genre"},
                                         {"name": "price", "type": "float", "label": "Price"},
                                         {"name": "seats_left", "type": "int", "label": "Seats Left"},
                                         {"name": "show_date", "type": "date", "label": "Date"}]},
                   "transaction": {"name": "Booking", "plural": "bookings", "action_verb": "Book Seats",
                                   "quantity_label": "Seats", "extra_fields": []}},
    "requirements": {"summary": "TestFlix lets viewers book cinema seats online while managers run the schedule.",
                     "objectives": ["Book a seat in under a minute", "Never double-book a seat"],
                     "functional_requirements": [
                         {"text": "Viewers can browse upcoming shows", "priority": "Must"},
                         {"text": "Viewers can search shows and filter them by genre", "priority": "Must"},
                         {"text": "Viewers can book seats for a show", "priority": "Must"},
                         {"text": "Viewers can view and cancel my bookings", "priority": "Should"}],
                     "non_functional_requirements": [{"category": "Performance", "text": "Pages load in under one second"}],
                     "business_rules": ["Seats booked can never exceed seats left"],
                     "assumptions": ["Payment happens at the cinema"], "out_of_scope": ["Online payment"]},
    "architecture design": {"style": "Three-tier", "rationale": "Simple and secure.",
                            "components": [{"name": c, "technology": "t", "responsibility": "r"} for c in ("UI", "API", "DB")],
                            "indexes": [{"table": "shows", "column": "genre", "reason": "filter chips"},
                                        {"table": "shows", "column": "id", "reason": "invalid: primary key"}],
                            "security_threats": [{"threat": "SQL injection", "mitigation": "placeholders"},
                                                 {"threat": "XSS", "mitigation": "escaping"}],
                            "scalability_notes": ["stateless API"]},
    "project plan": {"milestones": [
        {"name": "Design", "phase": "sequential setup",
         "tasks": [{"title": "Agree the booking rules", "owner": "requirements", "estimate_hours": 2, "requirements": ["FR-1"]}]},
        {"name": "Build", "phase": "parallel build",
         "tasks": [{"title": "Booking endpoint", "owner": "codegen", "estimate_hours": 4, "requirements": ["FR-3", "fr 4"]},
                   {"title": "Booking tests", "owner": "testing", "estimate_hours": 2, "requirements": ["FR-3"]}]},
        {"name": "Close", "phase": "validation / close",
         "tasks": [{"title": "Review the code", "owner": "review", "estimate_hours": 1, "requirements": []},
                   {"title": "Write the docs", "owner": "documentation", "estimate_hours": 1, "requirements": []}]}]},
    "sample data": {"records": [{"title": f"Film {i}", "genre": ["Drama", "Comedy", "Sci-Fi"][i % 3], "price": 9.5 + i,
                                 "seats_left": 40 + i, "show_date": f"2027-01-1{i}", "emoji": "🎬"} for i in range(6)]},
    "business rules code": "Here is the function:\n```python\n" + GOOD_RULES + "\n```",
    "test design": {"test_plan": [{"requirement": "FR-3", "scenario": "Booking more seats than left is refused", "type": "unit"},
                                  {"requirement": "FR-2", "scenario": "Filtering by genre returns only that genre", "type": "unit"}],
                    "edge_cases": [{"name": "free show", "description": "price 0 is accepted", "requirement": "FR-3",
                                    "payload": {"price": 0}},
                                   {"name": "impossible date", "description": "Feb 30th", "requirement": "FR-1",
                                    "payload": {"show_date": "2027-02-30"}},
                                   {"name": "too expensive", "description": "the rule rejects price 900",
                                    "requirement": "FR-3", "payload": {"price": 900}}]},
    "code review": {"summary": "Clean, parameterised and well tested code.", "strengths": ["Atomic seat updates"],
                    "findings": [{"severity": "low", "category": "standards", "line": 3,
                                  "message": "Consider type hints on helpers", "suggestion": "Add hints"}]},
    "documentation": {"overview": "TestFlix is a small cinema booking site where viewers reserve seats and managers maintain shows.",
                      "key_features": ["Browse shows", "Book seats", "Cancel bookings"],
                      "user_guide": ["Sign up", "Pick a show", "Press Book Seats"],
                      "architecture_summary": "SPA, REST API and SQLite.", "limitations": ["No online payment"],
                      "future_work": ["Email tickets"]},
}


@pytest.mark.parametrize("bad_step, failed, finished", [("test design", "testing", "codegen"),
                                                        ("sample data", "codegen", "testing")])
def test_one_failing_build_agent_never_leaves_the_other_waiting(tmp_path, monkeypatch, bad_step, failed, finished):
    import amsea.orchestrator as orch
    fake = FakeLLM({**copy.deepcopy(FAKE_ANSWERS), bad_step: {}})
    monkeypatch.setattr(orch, "LLM", lambda: fake)
    monkeypatch.setattr(orch, "WORKSPACE", tmp_path)
    run = Run("Cinema seat booking site")
    run.workdir = run.memory.workdir = tmp_path / run.id
    m = asyncio.run(asyncio.wait_for(run.execute(), timeout=60))      # used to block for 30 minutes
    assert not m["success"] and m["status"][failed] == "failed" and m["status"][finished] == "done"
    assert (run.workdir / "memory.json").exists()                     # the partial result is saved


def test_full_pipeline_driven_by_llm_answers(tmp_path, monkeypatch):
    import amsea.orchestrator as orch
    fake = FakeLLM(copy.deepcopy(FAKE_ANSWERS))
    monkeypatch.setattr(orch, "LLM", lambda: fake)
    monkeypatch.setattr(orch, "WORKSPACE", tmp_path)
    run = Run("Cinema seat booking site")
    run.workdir = tmp_path / run.id
    run.memory.workdir = run.workdir
    m = asyncio.run(run.execute())
    mem = run.memory
    assert m["success"], m["errors"]
    sources = {(p["agent"], p["step"]): p["source"] for p in mem.read("provenance")}
    assert set(sources.values()) == {"llm"}, sources                    # every step came from the LLM
    assert len(sources) == 9
    app = (run.workdir / "app" / "backend" / "app.py").read_text(encoding="utf-8")
    assert "def validate_show" in app and "problems = validate_show(item.model_dump())" in app
    assert mem.read("codeArtifacts")["llm_code"]["validator"]["rules"] == ["Price must be at most 500"]
    assert "CREATE INDEX IF NOT EXISTS idx_shows_genre ON shows(genre);" in app and "idx_shows_id" not in app
    tests = mem.read("testResults")
    assert tests["failed"] == 0 and tests["errors"] == 0, [c for c in tests["cases"] if c["outcome"] != "passed"]
    assert sum(c["kind"] == "llm-edge" for c in tests["cases"]) == 3
    assert mem.read("review")["verdict"] == "approved" and mem.read("review")["llm"]["summary"]
    assert mem.read("requirements")["project_name"] == "TestFlix"
    assert "🧠" in (run.workdir / "app" / "README.md").read_text(encoding="utf-8")
