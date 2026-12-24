"""Testing Agent - authors tests from the API contract while the code is still being written
(parallel build phase), then executes them and reports failures back to Code Generation.

LLM step "test design": the LLM writes a test plan linked to the functional requirements and
designs edge-case inputs (boundaries, malformed dates, odd text...). Those inputs are rendered into
pytest functions with a fixed oracle (201 or 422, never a crash; accepted data reads back unchanged).
Deterministic contract tests cover every endpoint and business rule.
"""
from __future__ import annotations

import asyncio
import json
import os
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path

from ..engine.normalize import clean_text, snake
from ..engine.test_gen import render_edge_tests, render_tests, sample_value
from .base import Agent

TASK_TESTS = """Design tests for this application's API as a senior QA engineer.
1. test_plan: 4-8 test scenarios, each linked to one functional requirement ID (FR-n) and typed
   unit / integration / edge case.
2. edge_cases: 3-6 unusual but plausible inputs for creating a {entity}. Each one changes 1-3 fields of the
   valid record below to a boundary or tricky value: empty or very long text, zero or huge numbers, impossible
   dates (2027-02-30), unusual characters, emoji, SQL-looking text. The API must accept such a record or
   reject it with HTTP 422 - it must never crash. Give each case a short snake_case name."""


def edge_schema(entity: dict) -> dict:
    props = {f["name"]: {"type": {"int": "integer", "float": "number"}.get(f["type"], "string")}
             for f in entity["fields"]}
    return {"type": "object", "properties": {
        "test_plan": {"type": "array", "minItems": 3, "maxItems": 8, "items": {
            "type": "object", "properties": {"requirement": {"type": "string"}, "scenario": {"type": "string"},
                                             "type": {"type": "string", "enum": ["unit", "integration", "edge case"]}},
            "required": ["requirement", "scenario", "type"]}},
        "edge_cases": {"type": "array", "minItems": 3, "maxItems": 6, "items": {
            "type": "object", "properties": {"name": {"type": "string"}, "description": {"type": "string"},
                                             "requirement": {"type": "string"},
                                             "payload": {"type": "object", "properties": props}},
            "required": ["name", "description", "requirement", "payload"]}}},
        "required": ["test_plan", "edge_cases"]}


def _fr(raw, valid: set[str]) -> str | None:
    m = re.search(r"(\d+)", str(raw or ""))
    fid = f"FR-{m.group(1)}" if m else None
    return fid if fid in valid else None


def normalize_tests(d: dict, entity: dict, fr_ids: list[str], default_cover: list[str]) -> dict:
    valid = set(fr_ids)
    names = {f["name"] for f in entity["fields"]}
    plan, seen_scen = [], set()
    for p in d.get("test_plan") or []:
        if isinstance(p, dict):
            scen = clean_text(p.get("scenario"), 200)
            if len(scen) >= 8 and scen.lower() not in seen_scen:
                seen_scen.add(scen.lower())
                plan.append({"requirement": _fr(p.get("requirement"), valid) or "-", "scenario": scen,
                             "type": p.get("type") if p.get("type") in ("unit", "integration", "edge case") else "unit"})
    if len(plan) < 2:
        raise ValueError("test_plan needs at least 3 scenarios with a requirement ID and a description")
    cases, seen = [], set()
    for e in d.get("edge_cases") or []:
        if not isinstance(e, dict) or not isinstance(e.get("payload"), dict):
            continue
        payload = {k: v for k, v in e["payload"].items()
                   if k in names and (v is None or isinstance(v, (str, int, float, bool)))}
        if not payload:
            continue
        base = snake(e.get("name")) or f"case_{len(cases) + 1}"
        test = f"test_llm_{base}"[:60]
        while test in seen:
            test += "_2"
        seen.add(test)
        fid = _fr(e.get("requirement"), valid)
        cases.append({"test": test, "payload": payload, "covers": [fid] if fid else default_cover,
                      "description": clean_text(e.get("description"), 160) or base.replace("_", " ")})
    if len(cases) < 2:
        raise ValueError("give at least 3 edge_cases whose payload changes real field names of the record")
    return {"plan": plan, "cases": cases[:6]}


class TestingAgent(Agent):
    __test__ = False  # not a pytest test class
    agentId = "testing"
    title = "Testing Agent"
    persona = "You are a meticulous QA engineer who designs tests that find real bugs."

    @property
    def root(self) -> Path:
        return self.memory.workdir / "app"

    async def executeTask(self) -> str:
        mem = self.memory
        try:
            n = await asyncio.to_thread(self.author)      # runs concurrently with Code Generation
        except Exception:
            mem.signal("tests_done:1").set()              # never leave Code Generation waiting
            raise
        self.log("waiting for Code Generation Agent to push modules...")
        rnd, res = 1, {}
        while True:
            await asyncio.wait_for(mem.signal(f"code_ready:{rnd}").wait(), timeout=1800)
            try:
                res = await asyncio.to_thread(self.execute, rnd)
            except Exception as exc:
                res = {"round": rnd, "total": 0, "passed": 0, "failed": 0, "errors": 1, "cases": [],
                       "error": f"{type(exc).__name__}: {exc}"}
                self.log(f"test execution error: {res['error']}", "error")
            self.writeMemory("testResults", res)
            mem.signal(f"tests_done:{rnd}").set()
            if res["failed"] or res["errors"]:
                self.log(f"reported {res['failed'] + res['errors']} failure(s) to Code Generation Agent", "warn")
            await asyncio.wait_for(mem.signal(f"decision:{rnd}").wait(), timeout=1800)
            if mem.read("codegen_decision") != "retest":
                break
            rnd += 1
        return f"{res['passed']}/{res['total']} tests passed ({n} authored, {res.get('seconds', 0)}s)"

    def author(self) -> int:
        srs = self.readMemory("requirements")
        arch = self.readMemory("architecture")
        c = arch["contract"]
        ent = c["entity"]
        fr_map: dict[str, list[str]] = {}
        for r in srs["functional"]:
            fr_map.setdefault(r["key"], []).append(r["id"])
        fr_map.setdefault("security", []).extend(n["id"] for n in srs["non_functional"] if n["category"] == "Security")
        fr_map["system"] = [n["id"] for n in srs["non_functional"] if n["category"] == "Reliability"]
        fr_map["ui"] = [n["id"] for n in srs["non_functional"] if n["category"] == "Usability"]
        src, catalogue = render_tests(c, fr_map)
        units = sum(1 for t in catalogue if t["kind"] == "unit")
        self.log(f"authored {units} unit + {len(catalogue) - units} integration contract tests")

        payload = {f["name"]: sample_value(f, ent["capacity"]) for f in ent["fields"]}
        fr_ids = [r["id"] for r in srs["functional"]]
        example_field = ent["capacity"] or ent["price"] or ent["title"]
        example_value = "" if example_field == ent["title"] else 0
        design = self.think(
            "test design", TASK_TESTS.format(entity=ent["name"]),
            {"Functional requirements": "\n".join(f"- {r['id']}: {r['text']}" for r in srs["functional"]),
             "Business rules": "\n".join(f"- {r}" for r in srs["business_rules"]),
             f"{ent['name']} fields": "\n".join(f"- {f['name']}: {f['type']}" + ("" if f["required"] else " (optional)")
                                                for f in ent["fields"]),
             "A valid record": json.dumps(payload, ensure_ascii=False)},
            edge_schema(ent),
            json.dumps({"test_plan": [{"requirement": "FR-2", "scenario": "<what this test checks, specific to this app>",
                                       "type": "unit"}],
                        "edge_cases": [{"name": "<short_snake_case_name>",
                                        "description": "<the tricky input and what should happen>",
                                        "requirement": "FR-3", "payload": {example_field: example_value}}]},
                       ensure_ascii=False),
            normalize=lambda d: normalize_tests(d, ent, fr_ids, fr_map.get("manage", [])),
            fallback=lambda: {"plan": [], "cases": []}, max_tokens=1200, temperature=0.4)
        plan = design["plan"]
        if design["cases"]:
            edge_src, edge_cat = render_edge_tests(c, design["cases"], self.llm.model or "llm")
            src += edge_src
            catalogue += edge_cat
            self.log(f"added {len(edge_cat)} LLM-designed edge-case tests")
        (self.root / "tests").mkdir(parents=True, exist_ok=True)
        (self.root / "tests" / "test_app.py").write_text(src, encoding="utf-8")
        (self.root / "tests" / "__init__.py").write_text("", encoding="utf-8")
        covered = sorted({r for t in catalogue for r in t["covers"]}, key=lambda s: (s[:2], int(s.split("-")[1])))
        self.writeMemory("testArtifacts", {"file": "tests/test_app.py", "tests": catalogue, "covers": covered,
                                           "plan": plan})
        return len(catalogue)

    def execute(self, rnd: int) -> dict:
        if not (self.root / "backend" / "app.py").exists():
            raise RuntimeError("no generated code found")
        report = self.root / "tests" / "report.xml"
        self.log(f"round {rnd}: running pytest")
        t0 = time.perf_counter()
        env = {**os.environ, "PYTHONDONTWRITEBYTECODE": "1"}
        proc = subprocess.run(
            [sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider", "-W", "ignore::DeprecationWarning",
             f"--junitxml={report}", "tests/test_app.py"],
            cwd=self.root, capture_output=True, text=True, timeout=600, env=env,
        )
        secs = round(time.perf_counter() - t0, 2)
        catalogue = {t["name"]: t for t in (self.readMemory("testArtifacts") or {}).get("tests", [])}
        cases = []
        if report.exists():
            for tc in ET.parse(report).getroot().iter("testcase"):
                bad = tc.find("failure") if tc.find("failure") is not None else tc.find("error")
                outcome = "passed" if bad is None else ("failed" if tc.find("failure") is not None else "error")
                if tc.find("skipped") is not None:
                    outcome = "skipped"
                name = tc.get("name")
                meta = catalogue.get(name, {})
                cases.append({"name": name, "outcome": outcome, "time": float(tc.get("time", 0)),
                              "kind": meta.get("kind", "unit"), "covers": meta.get("covers", []),
                              "description": meta.get("description", ""),
                              "message": (bad.get("message", "") + "\n" + (bad.text or ""))[:1500] if bad is not None else ""})
            report.unlink()
        passed = sum(c["outcome"] == "passed" for c in cases)
        failed = sum(c["outcome"] == "failed" for c in cases)
        errors = sum(c["outcome"] == "error" for c in cases) + (0 if cases else 1)
        self.log(f"round {rnd}: {passed} passed, {failed} failed, {errors} errors in {secs}s",
                 "info" if not failed and not errors else "warn")
        return {"round": rnd, "total": len(cases), "passed": passed, "failed": failed, "errors": errors,
                "seconds": secs, "cases": cases, "output": proc.stdout[-3000:] + proc.stderr[-1500:]}
