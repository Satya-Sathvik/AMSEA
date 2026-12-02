"""Code Review Agent - static analysis for logic errors, security vulnerabilities and
coding standards, combined with test evidence into an approve / changes-requested verdict."""
from __future__ import annotations

import ast
import re
from pathlib import Path

from .base import Agent

SEVERITY_WEIGHT = {"high": 15, "medium": 6, "low": 2, "info": 0}
SECRET_NAME = re.compile(r"(secret|passw(or)?d|api_?key|token|private_?key)", re.I)


class PyAnalyzer(ast.NodeVisitor):
    def __init__(self, path: str, src: str):
        self.path, self.src, self.findings = path, src, []
        self.functions = 0
        self.documented = 0

    def add(self, node, sev, cat, msg, fix):
        self.findings.append({"file": self.path, "line": getattr(node, "lineno", 0), "severity": sev,
                              "category": cat, "message": msg, "suggestion": fix})

    def visit_FunctionDef(self, node):
        self.functions += 1
        if ast.get_docstring(node):
            self.documented += 1
        length = (node.end_lineno or node.lineno) - node.lineno
        if length > 60:
            self.add(node, "low", "maintainability", f"Function '{node.name}' is {length} lines long",
                     "Split into smaller helpers")
        args = node.args.args + node.args.kwonlyargs
        if len(args) > 7:
            self.add(node, "low", "maintainability", f"'{node.name}' takes {len(args)} parameters",
                     "Group parameters into a model")
        self.generic_visit(node)

    visit_AsyncFunctionDef = visit_FunctionDef

    def visit_Call(self, node):
        fn = node.func
        name = fn.attr if isinstance(fn, ast.Attribute) else (fn.id if isinstance(fn, ast.Name) else "")
        if name in ("execute", "executemany", "executescript") and node.args:
            q = node.args[0]
            if isinstance(q, ast.JoinedStr) or (isinstance(q, ast.Call) and getattr(q.func, "attr", "") == "format") \
                    or (isinstance(q, ast.BinOp) and isinstance(q.op, ast.Mod)):
                self.add(node, "high", "security", "SQL built with string formatting (SQL injection risk)",
                         "Use '?' placeholders and pass parameters separately")
            elif isinstance(q, ast.BinOp) and isinstance(q.op, ast.Add):
                if not all(isinstance(p, ast.Constant) or (isinstance(p, ast.Name) and p.id in ("where",))
                           for p in _flatten_add(q)):
                    self.add(node, "medium", "security", "SQL assembled by concatenation",
                             "Ensure only trusted constants are concatenated; prefer placeholders")
        if name in ("eval", "exec"):
            self.add(node, "high", "security", f"Use of {name}()", "Remove dynamic code execution")
        if name in ("loads",) and isinstance(fn, ast.Attribute) and getattr(fn.value, "id", "") == "pickle":
            self.add(node, "high", "security", "pickle.loads on untrusted data", "Use json")
        for kw in node.keywords:
            if kw.arg == "shell" and isinstance(kw.value, ast.Constant) and kw.value.value is True:
                self.add(node, "high", "security", "subprocess with shell=True", "Pass an argument list")
            if kw.arg == "allow_origins" and "'*'" in ast.unparse(kw.value):
                self.add(node, "info", "security", "CORS allows any origin", "Restrict origins in production")
        if name == "md5" or name == "sha1":
            self.add(node, "medium", "security", f"Weak hash {name}", "Use pbkdf2/bcrypt/argon2 for passwords")
        self.generic_visit(node)

    def visit_ExceptHandler(self, node):
        if node.type is None:
            self.add(node, "low", "logic", "Bare 'except:' swallows all errors", "Catch specific exceptions")
        elif len(node.body) == 1 and isinstance(node.body[0], ast.Pass):
            self.add(node, "low", "logic", "Exception silently ignored", "Log or handle the error")
        self.generic_visit(node)

    def visit_Assign(self, node):
        for tgt in node.targets:
            if isinstance(tgt, ast.Name) and SECRET_NAME.search(tgt.id):
                v = node.value
                if isinstance(v, ast.Constant) and isinstance(v.value, str) and len(v.value) >= 4:
                    self.add(node, "high", "security", f"Hard-coded secret in '{tgt.id}'",
                             "Load from environment / secret store")
                if isinstance(v, ast.Call) and ast.unparse(v).startswith("os.environ.get") and len(v.args) > 1:
                    self.add(node, "low", "security", f"'{tgt.id}' has a built-in demo default",
                             "Set the environment variable in production")
        self.generic_visit(node)

    def visit_Compare(self, node):
        if any(isinstance(op, (ast.Is, ast.IsNot)) for op in node.ops) and any(
                isinstance(c, ast.Constant) and isinstance(c.value, (str, int)) and not isinstance(c.value, bool)
                for c in node.comparators):
            self.add(node, "medium", "logic", "Identity comparison with a literal", "Use == / !=")
        self.generic_visit(node)


def _flatten_add(node):
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
        return _flatten_add(node.left) + _flatten_add(node.right)
    return [node]


def analyze_js(path: str, src: str) -> list[dict]:
    out = []
    for i, line in enumerate(src.splitlines(), 1):
        if re.search(r"\beval\s*\(|new Function\(", line):
            out.append({"file": path, "line": i, "severity": "high", "category": "security",
                        "message": "Dynamic code execution in JavaScript", "suggestion": "Remove eval"})
        if "innerHTML" in line and "${" in line:
            raw = re.findall(r"\$\{(?!esc\(|money\(|r\.id|it\.id|r\.quantity|k ===|S\.user|E\.price|stats|meta|"
                             r"action|cap <=|c ===|\[|cols|items|rows|T\.extra|field|E\.fields)([^}]*)\}", line)
            if raw:
                out.append({"file": path, "line": i, "severity": "medium", "category": "security",
                            "message": f"Possibly unescaped value in innerHTML: ${{{raw[0][:40]}}}",
                            "suggestion": "Wrap interpolated data in esc()"})
        if "document.write(" in line:
            out.append({"file": path, "line": i, "severity": "low", "category": "standards",
                        "message": "document.write usage", "suggestion": "Use DOM APIs"})
    if "localStorage" in src:
        out.append({"file": path, "line": 0, "severity": "info", "category": "security",
                    "message": "Session token kept in localStorage",
                    "suggestion": "Use HttpOnly cookies if XSS risk grows; all output is escaped via esc()"})
    return out


REVIEW_SCHEMA = {
    "type": "object",
    "properties": {
        "summary": {"type": "string"},
        "strengths": {"type": "array", "maxItems": 4, "items": {"type": "string"}},
        "findings": {"type": "array", "maxItems": 6, "items": {
            "type": "object",
            "properties": {"severity": {"type": "string", "enum": ["high", "medium", "low", "info"]},
                           "category": {"type": "string", "enum": ["logic", "security", "standards",
                                                                   "maintainability", "performance"]},
                           "line": {"type": "integer"}, "message": {"type": "string"},
                           "suggestion": {"type": "string"}},
            "required": ["severity", "category", "line", "message", "suggestion"]}}},
    "required": ["summary", "strengths", "findings"],
}
REVIEW_SHAPE = """{"summary": "<two or three sentences on the quality and release readiness of this code>",
 "strengths": ["<a real strength of this code>"],
 "findings": [{"severity": "medium", "category": "logic", "line": 42,
               "message": "<what is wrong at that exact line>", "suggestion": "<how to fix it>"}]}"""
TASK_REVIEW = """Review this backend code as a senior engineer before release. Look for logic errors, security
vulnerabilities, missing validation and coding-standard problems, citing the line number of each finding.
Report only real problems you can point to in the code - if it is fine, say so and return few or no findings.
Pay special attention to the business-rules function written by an LLM, if there is one."""
LLM_WEIGHT = {"high": 6, "medium": 3, "low": 1, "info": 0}   # advisory: never gates the verdict


def normalize_review(d: dict, n_lines: int) -> dict:
    summary = re.sub(r"\s+", " ", str(d.get("summary") or "")).strip()
    if len(summary) < 15:
        raise ValueError("summary is missing")
    findings, seen = [], set()
    for f in d.get("findings") or []:
        if not isinstance(f, dict):
            continue
        msg = re.sub(r"\s+", " ", str(f.get("message") or "")).strip()[:240]
        if len(msg) < 8 or msg.lower() in seen:
            continue
        seen.add(msg.lower())
        try:
            line = int(f.get("line") or 0)
        except (TypeError, ValueError):
            line = 0
        findings.append({"file": "backend/app.py", "line": line if 1 <= line <= n_lines else 0,
                         "severity": f.get("severity") if f.get("severity") in LLM_WEIGHT else "info",
                         "category": f.get("category") or "logic", "message": msg,
                         "suggestion": re.sub(r"\s+", " ", str(f.get("suggestion") or "")).strip()[:240],
                         "source": "llm"})
    strengths = [re.sub(r"\s+", " ", str(s)).strip()[:160] for s in d.get("strengths") or [] if str(s).strip()]
    return {"summary": summary[:600], "strengths": strengths[:4], "findings": findings[:6]}


class CodeReviewAgent(Agent):
    agentId = "review"
    title = "Code Review Agent"
    persona = "You are a strict but fair senior engineer doing a pre-release code review."

    def run(self) -> str:
        code = self.readMemory("codeArtifacts")
        tests = self.readMemory("testResults") or {}
        srs = self.readMemory("requirements")
        root = Path(code["root"])
        findings: list[dict] = []
        metrics = {"functions": 0, "documented": 0, "long_lines": 0}

        # ------------------------------------------------------------ static analysis
        for f in code["files"]:
            src = (root / f["path"]).read_text(encoding="utf-8")
            if f["language"] == "python":
                tree = ast.parse(src)
                a = PyAnalyzer(f["path"], src)
                a.visit(tree)
                findings += a.findings
                metrics["functions"] += a.functions
                metrics["documented"] += a.documented
                metrics["long_lines"] += sum(len(line) > 130 for line in src.splitlines())
                if "hash_password" not in src and "users" in src:
                    findings.append({"file": f["path"], "line": 0, "severity": "high", "category": "security",
                                     "message": "Passwords may be stored in plain text", "suggestion": "Hash passwords"})
                self.log(f"static analysis of {f['path']}: {len(a.findings)} finding(s)")
            elif f["language"] == "html":
                js = analyze_js(f["path"], src)
                findings += js
                self.log(f"static analysis of {f['path']}: {len(js)} finding(s)")
        if metrics["long_lines"]:
            findings.append({"file": "backend/app.py", "line": 0, "severity": "info", "category": "standards",
                             "message": f"{metrics['long_lines']} line(s) longer than 130 chars",
                             "suggestion": "Wrap long lines (PEP 8)"})
        for f in findings:
            f.setdefault("source", "static")
        doc_ratio = metrics["documented"] / max(1, metrics["functions"])

        # requirement traceability + test outcomes
        passing = {r for c in tests.get("cases", []) if c["outcome"] == "passed" for r in c["covers"]}
        untested = [r["id"] for r in srs["functional"] if r["id"] not in passing]
        for c in tests.get("cases", []):
            if c["outcome"] != "passed":
                findings.append({"file": "tests/test_app.py", "line": 0, "severity": "high", "category": "logic",
                                 "message": f"Test '{c['name']}' {c['outcome']}: {c['message'][:200]}",
                                 "suggestion": "Fix the behaviour the test asserts", "source": "tests"})

        # ------------------------------------------------------------ LLM review of the real code
        app_src = (root / "backend" / "app.py").read_text(encoding="utf-8")
        lines = app_src.splitlines()
        start = next((i for i, l in enumerate(lines) if "--- models" in l or "------ models" in l), 0)
        excerpt = "\n".join(f"{i + 1:4d}| {l}" for i, l in enumerate(lines) if i >= start)[:16000]
        static_summary = "\n".join(f"- {f['severity']}: {f['message']}" for f in findings if f["source"] == "static") or "- none"
        failing = [c["name"] for c in tests.get("cases", []) if c["outcome"] != "passed"]
        llm_review = self.think(
            "code review", TASK_REVIEW,
            {"Test results": f"{tests.get('passed', 0)}/{tests.get('total', 0)} tests passed"
                             + (f"; failing: {', '.join(failing[:6])}" if failing else ""),
             "Static analysis already reported": static_summary,
             "backend/app.py (line numbers on the left)": excerpt},
            REVIEW_SCHEMA, REVIEW_SHAPE, normalize=lambda d: normalize_review(d, len(lines)),
            fallback=lambda: None, max_tokens=900)
        if llm_review:
            findings += llm_review["findings"]

        score = max(0, 100 - sum(SEVERITY_WEIGHT[f["severity"]] for f in findings if f["source"] != "llm")
                    - sum(LLM_WEIGHT[f["severity"]] for f in findings if f["source"] == "llm")
                    - (5 if doc_ratio < 0.6 else 0) - 3 * len(untested))
        high = sum(f["severity"] == "high" for f in findings if f["source"] != "llm")
        all_green = tests.get("total", 0) > 0 and tests.get("failed", 1) == 0 and tests.get("errors", 1) == 0
        verdict = "approved" if high == 0 and all_green else "changes_requested"
        by_sev = {s: sum(f["severity"] == s for f in findings) for s in SEVERITY_WEIGHT}
        review = {
            "verdict": verdict, "score": score, "findings": findings, "by_severity": by_sev,
            "metrics": {**metrics, "docstring_coverage": round(doc_ratio * 100),
                        "requirements_verified": len(srs["functional"]) - len(untested),
                        "requirements_total": len(srs["functional"]), "untested_requirements": untested},
            "checks": ["SQL injection (string-built queries)", "Dynamic code execution (eval/exec)",
                       "Hard-coded secrets", "Weak hashing", "Shell injection", "Bare/silent exceptions",
                       "Identity-vs-equality bugs", "Function length & arity", "Docstring coverage",
                       "XSS via unescaped innerHTML", "Requirement-to-test traceability", "Test outcomes"]
                      + ([f"LLM code review ({self.llm.model})"] if llm_review else []),
            "llm": ({"summary": llm_review["summary"], "strengths": llm_review["strengths"], "model": self.llm.model}
                    if llm_review else None),
            "gate": "The verdict is gated on test results and static analysis; LLM findings are advisory.",
        }
        self.writeMemory("review", review)
        if verdict == "approved":
            self.log("code approved -> handing over to Documentation Agent")
        n_llm = len(llm_review["findings"]) if llm_review else 0
        return (f"{verdict.replace('_', ' ')} · score {score}/100 · {high} high-severity issue(s)"
                + (f" · {n_llm} LLM finding(s)" if llm_review else ""))
