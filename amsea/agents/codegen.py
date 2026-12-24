"""Code Generation Agent - builds backend + frontend from the architecture contract.

LLM steps:
  1. "sample data"     - the LLM writes the realistic records the app ships with.
  2. "business rules"  - the LLM writes real Python code (validate_<entity>) enforcing the SRS business
                         rules. It is statically checked and executed in a sandboxed subprocess against
                         valid records and edge-case probes before it is accepted into the app.
  3. "repair"          - when the Testing Agent reports failures, the LLM gets the failing tests and
                         its own code and must fix it (generate -> test -> repair loop).
The framework layer (auth, persistence, CRUD, transactions) comes from a verified scaffold, so a
small model's mistakes can never take the whole application down.
"""
from __future__ import annotations

import asyncio
import json
import py_compile
import re
from pathlib import Path

from ..engine.backend_gen import render_backend
from ..engine.frontend_gen import render_frontend
from ..engine.normalize import (check_validator, extract_code, normalize_seed, probe_records,
                                rules_from_code, synth_seed)
from ..engine.test_gen import sample_value
from .base import Agent

MAX_ROUNDS = 3

def file_info(root: Path, rel: str) -> dict:
    p = root / rel
    text = p.read_text(encoding="utf-8")
    lang = {".py": "python", ".html": "html", ".md": "markdown", ".txt": "text", ".bat": "batch",
            ".sh": "shell"}.get(p.suffix, "text")
    return {"path": rel, "lines": text.count("\n") + 1, "bytes": len(text.encode()), "language": lang}


def seed_schema(entity: dict) -> dict:
    props = {f["name"]: {"type": {"int": "integer", "float": "number"}.get(f["type"], "string")}
             for f in entity["fields"]}
    return {"type": "object", "properties": {"records": {
        "type": "array", "minItems": 5, "maxItems": 8,
        "items": {"type": "object", "properties": props, "required": list(props)}}}, "required": ["records"]}


def example_value(f: dict):
    return {"int": 12, "float": 9.5, "date": "2027-03-14", "datetime": "2027-03-14 18:30",
            "text": "One short sentence about it"}.get(f["type"], "✨" if f["name"] == "emoji" else f"Example {f['label']}")


class CodeGenerationAgent(Agent):
    agentId = "codegen"
    title = "Code Generation Agent"
    persona = "You are a senior Python developer who writes small, correct, defensive code."

    @property
    def root(self) -> Path:
        return self.memory.workdir / "app"

    async def executeTask(self) -> str:
        self.round = 1
        try:
            return await self._build_and_fix()
        except Exception:                      # never leave the Testing Agent waiting for a decision
            self.memory.write("codegen_decision", "abort", self.agentId)
            self.memory.signal(f"decision:{self.round}").set()
            raise

    async def _build_and_fix(self) -> str:
        mem = self.memory
        try:
            summary = await asyncio.to_thread(self.generate)
        finally:
            mem.signal("code_ready:1").set()   # never leave the Testing Agent waiting
        self.log("notified Testing Agent: new modules ready")
        rnd, repaired = 1, False
        while True:
            await asyncio.wait_for(mem.signal(f"tests_done:{rnd}").wait(), timeout=1800)
            res = self.readMemory("testResults")
            if res is None:
                self.log("the Testing Agent stopped before running any test; the code is untested", "warn")
                break
            failed = res.get("failed", 0) + res.get("errors", 0)
            decision = "accept"
            if failed and rnd < MAX_ROUNDS:
                self.log(f"received {failed} failing test(s) from the Testing Agent", "warn")
                if self.contract.get("validation") and not repaired:
                    repaired = True
                    if not await asyncio.to_thread(self.repair_rules, res):
                        self.drop_rules("the LLM could not repair its business-rules code")
                    decision = "retest"
                elif self.contract.get("validation"):
                    self.drop_rules("its business-rules code still fails after repair")
                    decision = "retest"
                else:
                    self.log("failures are outside the LLM-written code; escalating to Code Review", "warn")
            elif failed:
                self.log(f"{failed} test(s) still failing after {rnd} round(s); escalating to Code Review", "warn")
            else:
                self.log("all tests green - code accepted")
            mem.write("codegen_decision", decision, self.agentId)
            mem.signal(f"decision:{rnd}").set()
            if decision != "retest":
                break
            self.round = rnd = rnd + 1
            mem.signal(f"code_ready:{rnd}").set()
        return summary + (f" · {rnd} test rounds" if rnd > 1 else "")

    # ------------------------------------------------------------------ generation
    def generate(self) -> str:
        arch = self.readMemory("architecture")
        srs = self.readMemory("requirements")
        self.contract = c = arch["contract"]
        ent = c["entity"]
        (self.root / "backend").mkdir(parents=True, exist_ok=True)

        # 1. sample data (LLM)
        cat_label = next(f["label"] for f in ent["fields"] if f["name"] == ent["category"])
        cap = (f" {ent['capacity']} must be a positive whole number (how many are available)."
               if ent["capacity"] else "")
        price = f" {ent['price']} is a realistic price." if ent["price"] else ""
        ent["seed"] = self.think(
            "sample data",
            f"Create 6 realistic, varied sample {ent['label'].lower()} for {c['app_name']} ({c['tagline']}) so the "
            f"app looks real on first launch. Fill EVERY field with a value of the right type: str/text = text, "
            f"int = whole number, float = decimal number, date = YYYY-MM-DD in 2027, datetime = YYYY-MM-DD HH:MM in "
            f"2027. Use at least 3 different {cat_label} values.{cap}{price} Give each record a fitting emoji.",
            {"Fields": "\n".join(f"- {f['name']} ({f['type']}): {f['label']}" for f in ent["fields"])},
            seed_schema(ent), json.dumps({"records": [{f["name"]: example_value(f) for f in ent["fields"]}]},
                                         ensure_ascii=False),
            normalize=lambda d: self._check_seed(d, ent, c["emoji"]),
            fallback=lambda: ent["seed"] or synth_seed(ent, c["emoji"]),
            max_tokens=1400, temperature=0.6)
        self.log(f"sample data: {len(ent['seed'])} records")

        # 2. business rules as real code (LLM, optional enhancement)
        c["validation"] = self.write_rules(srs, c)
        self.render()
        files = [file_info(self.root, p) for p in
                 ("backend/app.py", "index.html", "requirements.txt", "run.bat", "run.sh")]
        self.writeMemory("codeArtifacts", {"root": str(self.root), "files": files,
                                           "loc": sum(f["lines"] for f in files),
                                           "llm_code": self._llm_code_info()})
        llm_part = f", LLM-written rules: {len(c['validation']['rules'])}" if c.get("validation") else ""
        return f"{len(files)} files, {sum(f['lines'] for f in files)} lines{llm_part}"

    def _check_seed(self, d, ent, emoji) -> list[list]:
        rows = normalize_seed(d, ent, emoji)
        copied = sum(any(isinstance(v, str) and v.startswith("Example ") for v in r) for r in rows)
        if copied > 1:
            raise ValueError("the records copy the illustration ('Example ...'); write real, varied values")
        return rows

    def _samples(self) -> tuple[list[dict], list[dict], str]:
        ent = self.contract["entity"]
        names = [f["name"] for f in ent["fields"]]
        payload = {f["name"]: sample_value(f, ent["capacity"]) for f in ent["fields"]}
        # the contract tests send these records, so the rules must accept them as well
        test_variants = [{**payload, ent["title"]: "Zyx Unique 1a2b3c"}, {**payload, ent["category"]: "CatX"},
                         {**payload, ent["title"]: "Renamed"}]
        # leaving an optional field empty is always valid
        optional_empty = [{**payload, f["name"]: None} for f in ent["fields"] if not f["required"]]
        valid = [dict(zip(names, row)) for row in ent["seed"]] + [payload] + test_variants + optional_empty
        return valid, probe_records(ent, payload), f"validate_{ent['singular']}"

    def write_rules(self, srs: dict, c: dict) -> dict | None:
        ent = c["entity"]
        valid, probes, fname = self._samples()
        rules = srs.get("business_rules", [])
        return self.think(
            "business rules code",
            f"Write the Python function `{fname}(data: dict) -> list[str]` that enforces this app's business rules on "
            f"ONE {ent['name']} record before it is saved. Return a list of short error messages (empty list = valid).\n"
            f"- Implement 2-4 checks that follow from the requirements (sensible ranges, formats, cross-field logic).\n"
            f"- Keep it short: at most 25 lines, no comments.\n"
            f"- Never reject the example records - they are valid.\n"
            f"- Never raise: optional fields may be None and date strings may be malformed (use try/except).\n"
            f"- Standard library only (re, datetime, math), imported INSIDE the function. No I/O, network or database.",
            {"Record fields (types are already checked by the API)":
                 "\n".join(f"- {f['name']}: {f['type']}{'' if f['required'] else ' (optional, may be None)'}"
                           for f in ent["fields"]),
             "Business rules from the SRS": "\n".join(f"- {r}" for r in rules),
             "Valid example records": json.dumps(valid[:3], ensure_ascii=False)},
            None, self._example_rules(ent, fname), fmt="python",
            normalize=lambda text: self._check_rules(text, fname, valid, probes),
            required=False, max_tokens=900, temperature=0.2, attempts=3)

    @staticmethod
    def _example_rules(ent: dict, fname: str) -> str:
        """The expected form only - a skeleton with no checks to copy; the LLM must write the checks."""
        fields = ", ".join(f"data.get('{f['name']}')" for f in ent["fields"][:3])
        return (f"def {fname}(data: dict) -> list[str]:\n    errors = []\n"
                f"    # your 2-4 checks here, reading values such as {fields}\n"
                f"    # and appending a short message to errors for each rule that is broken\n"
                f"    return errors")

    def _check_rules(self, text: str, fname: str, valid: list[dict], probes: list[dict]) -> dict:
        code = check_validator(extract_code(text), fname, valid, probes)
        rules = rules_from_code(code)
        if not rules:
            raise ValueError("the function enforces no rules: write 2-4 checks that append an error message "
                             "to errors when a rule is broken")
        return {"function": fname, "code": code, "rules": rules, "model": self.llm.model}

    def repair_rules(self, results: dict) -> bool:
        failures = [cs for cs in results.get("cases", []) if cs["outcome"] != "passed"]
        val = self.contract["validation"]
        valid, probes, fname = self._samples()
        fixed = self.think(
            "repair business rules",
            f"The generated app fails {len(failures)} test(s). Your function `{fname}` may be the cause (for example "
            f"it raised an exception, so the API answered 500, or it rejected valid data). Return a corrected "
            f"version that never raises and accepts every valid record.",
            {"Failing tests": "\n\n".join(f"{cs['name']}:\n{cs['message'][:700]}" for cs in failures[:5]),
             "Your current function": val["code"],
             "Valid example records": json.dumps(valid[:3], ensure_ascii=False)},
            None, val["code"], fmt="python", forbid_copy=False,      # the "example" is its own code
            normalize=lambda text: self._check_rules(text, fname, valid, probes),
            required=False, max_tokens=900, attempts=2)
        if not fixed:
            return False
        self.contract["validation"] = fixed
        self.render()
        self.log("applied the LLM's repaired business-rules code; requesting a re-test")
        return True

    def drop_rules(self, why: str) -> None:
        self.log(f"removing LLM business-rules code: {why}", "warn")
        self.record("business rules code", "removed")
        self.contract["validation"] = None
        self.render()

    def _llm_code_info(self) -> dict:
        v = self.contract.get("validation")
        return {"seed_records": len(self.contract["entity"]["seed"]),
                "validator": ({"function": v["function"], "rules": v["rules"], "model": v["model"],
                               "lines": v["code"].count("\n") + 1} if v else None)}

    # ------------------------------------------------------------------ rendering
    def render(self) -> None:
        c = self.contract
        root = self.root
        self.log("rendering backend/app.py (FastAPI + SQLite) and index.html")
        backend = render_backend(c)
        (root / "backend" / "app.py").write_text(backend, encoding="utf-8")
        (root / "index.html").write_text(render_frontend(c), encoding="utf-8")
        (root / "requirements.txt").write_text("fastapi>=0.110\nuvicorn[standard]>=0.29\nhttpx>=0.27\npytest>=8\n",
                                               encoding="utf-8")
        (root / "run.bat").write_text("@echo off\ncd /d %~dp0backend\npython -m uvicorn app:app --port 8001 --reload\n",
                                      encoding="utf-8")
        (root / "run.sh").write_text("#!/bin/sh\ncd \"$(dirname \"$0\")/backend\" && python -m uvicorn app:app --port 8001 --reload\n",
                                     encoding="utf-8")
        (root / ".gitignore").write_text("__pycache__/\n*.db\n.pytest_cache/\nreport.xml\n", encoding="utf-8")
        self.self_check(backend)
        mem_code = self.readMemory("codeArtifacts")
        if mem_code:   # keep shared memory in sync after a repair
            files = [file_info(root, p) for p in ("backend/app.py", "index.html", "requirements.txt", "run.bat", "run.sh")]
            mem_code.update(files=files, loc=sum(f["lines"] for f in files), llm_code=self._llm_code_info())
            self.memory.write("codeArtifacts", mem_code, self.agentId)

    def self_check(self, backend: str) -> None:
        arch = self.readMemory("architecture")
        py_compile.compile(str(self.root / "backend" / "app.py"), doraise=True)
        routes = set(re.findall(r'@app\.(get|post|put|delete)\("([^"]+)"', backend))
        missing = [f"{ep['method']} {ep['path']}" for ep in arch["api"]
                   if not any(m.upper() == ep["method"] and p.split("{")[0] == ep["path"].split("{")[0]
                              for m, p in routes)]
        if missing:
            raise RuntimeError(f"contract endpoints not implemented: {missing}")
        self.log(f"self-check passed: compiles, all {len(arch['api'])} contract endpoints implemented")
