"""Documentation Agent - reads every artifact in shared memory plus the generated source (via AST)
and writes the project documentation.

LLM step "documentation": the LLM writes the narrative parts - overview, key features, user
guide, architecture summary, limitations and future work. Reference material that must match the
code exactly (API reference, schemas, deployment commands, test and review tables) is generated
from the real artifacts so it can never drift from the implementation.
"""
from __future__ import annotations

import ast
from datetime import datetime
from pathlib import Path

from ..engine.normalize import clean_list, clean_text
from .base import Agent

DOCS_SCHEMA = {
    "type": "object",
    "properties": {
        "overview": {"type": "string", "maxLength": 900},
        "key_features": {"type": "array", "minItems": 3, "maxItems": 7, "items": {"type": "string"}},
        "user_guide": {"type": "array", "minItems": 3, "maxItems": 7, "items": {"type": "string"}},
        "architecture_summary": {"type": "string", "maxLength": 900},
        "limitations": {"type": "array", "maxItems": 4, "items": {"type": "string"}},
        "future_work": {"type": "array", "maxItems": 5, "items": {"type": "string"}},
    },
    "required": ["overview", "key_features", "user_guide", "architecture_summary", "limitations", "future_work"],
}
DOCS_SHAPE = """{"overview": "<one paragraph for a newcomer: what this app is, who it is for, what problem it solves>",
 "key_features": ["<a feature of this app, in user terms>"],
 "user_guide": ["<step 1 of using the running app>", "<step 2 of using the running app>"],
 "architecture_summary": "<how the frontend, API and database of this app work together>",
 "limitations": ["<an honest limitation of this app>"], "future_work": ["<a useful next feature>"]}"""
TASK_DOCS = """Write the narrative parts of this project's documentation for its users and new developers:
an overview paragraph, 3-7 key features, a 3-7 step user guide (how to use the running app), an architecture
summary, honest limitations and ideas for future work. Base everything on the facts below; do not invent
features that are not listed."""


def extract_routes(src: str) -> list[dict]:
    """Parse FastAPI decorators from the real code - docs always match the implementation."""
    routes = []
    for node in ast.walk(ast.parse(src)):
        if not isinstance(node, ast.FunctionDef):
            continue
        for d in node.decorator_list:
            if (isinstance(d, ast.Call) and isinstance(d.func, ast.Attribute)
                    and getattr(d.func.value, "id", "") == "app" and d.func.attr in ("get", "post", "put", "delete")):
                kws = {k.arg: k.value for k in d.keywords}
                if "include_in_schema" in kws:
                    continue
                deps = [ast.unparse(a) for a in node.args.defaults + [k for k in node.args.kw_defaults if k]]
                auth = ("Admin" if any("require_admin" in x for x in deps)
                        else "User" if any("require_user" in x for x in deps) else "Public")
                params = [a.arg for a in node.args.args
                          if a.arg not in ("db", "_", "user", "authorization")]
                body = next((ast.unparse(a.annotation) for a in node.args.args
                             if a.annotation is not None and ast.unparse(a.annotation).endswith("In")), None)
                status = ast.literal_eval(kws["status_code"]) if "status_code" in kws else 200
                routes.append({"method": d.func.attr.upper(), "path": ast.literal_eval(d.args[0]),
                               "function": node.name, "auth": auth, "params": params, "body": body,
                               "status": status, "doc": (ast.get_docstring(node) or "").strip()})
    return routes


def extract_models(src: str) -> dict[str, list[str]]:
    models = {}
    for node in ast.walk(ast.parse(src)):
        if isinstance(node, ast.ClassDef) and any(getattr(b, "id", "") == "BaseModel" for b in node.bases):
            models[node.name] = [ast.unparse(s) for s in node.body if isinstance(s, ast.AnnAssign)]
    return models


def normalize_docs(d: dict) -> dict:
    overview = clean_text(d.get("overview"), 900)
    if len(overview) < 40:
        raise ValueError("overview must be a full paragraph")
    out = {"overview": overview, "architecture_summary": clean_text(d.get("architecture_summary"), 900),
           "key_features": clean_list(d.get("key_features"), 200, 7, 8),
           "user_guide": clean_list(d.get("user_guide"), 200, 7, 5),
           "limitations": clean_list(d.get("limitations"), 200, 4, 8),
           "future_work": clean_list(d.get("future_work"), 200, 5, 8)}
    if len(out["key_features"]) < 3 or len(out["user_guide"]) < 3:
        raise ValueError("give at least 3 key_features and 3 user_guide steps")
    return out


class DocumentationAgent(Agent):
    agentId = "documentation"
    title = "Documentation Agent"
    persona = "You are a technical writer who explains software clearly to users and developers."

    def run(self) -> str:
        m = self.memory.snapshot()
        srs, arch, plan = m["requirements"], m["architecture"], m["taskList"]
        code, tests, review = m["codeArtifacts"], m["testResults"] or {}, m["review"] or {}
        c = arch["contract"]
        root = Path(code["root"])
        src = (root / "backend" / "app.py").read_text(encoding="utf-8")
        routes = extract_routes(src)
        models = extract_models(src)
        (root / "docs").mkdir(exist_ok=True)
        name = srs["project_name"]
        ent, tx = c["entity"], c["transaction"]
        validator = (code.get("llm_code") or {}).get("validator")

        ai = self.think(
            "documentation", TASK_DOCS,
            {"Project": f"{name} — {srs['summary']}",
             "Functional requirements": "\n".join(f"- {r['text']}" for r in srs["functional"]),
             "Data model": f"{ent['name']}: " + ", ".join(f["name"] for f in ent["fields"] if f["name"] != "emoji")
                           + (f"; users {tx['verb'].lower()} ({tx['name']})" if tx else ""),
             "Architecture": f"{arch['style']}. {arch.get('rationale', '')}",
             "REST API": "\n".join(f"- {r['method']} {r['path']} ({r['auth']})" for r in routes),
             "Quality": f"{tests.get('passed', 0)}/{tests.get('total', 0)} automated tests pass; code review "
                        f"{review.get('verdict', '').replace('_', ' ')} ({review.get('score')}/100)"
                        + (f"; business rules enforced in code: {'; '.join(validator['rules'])}" if validator else "")},
            DOCS_SCHEMA, DOCS_SHAPE, normalize=normalize_docs, fallback=lambda: None, max_tokens=1000)

        model = self.llm.model if ai else None
        files = {
            "README.md": self.readme(name, srs, c, tests, review, ai, model),
            "docs/API.md": self.api_doc(name, routes, models, c),
            "docs/DEPLOYMENT.md": self.deployment(name, c),
            "docs/SRS.md": self.srs_doc(srs),
            "docs/ARCHITECTURE.md": self.arch_doc(arch, plan),
            "docs/TEST_REPORT.md": self.test_doc(tests, m.get("testArtifacts") or {}),
            "docs/REVIEW.md": self.review_doc(review),
        }
        files["docs/PROJECT_REPORT.md"] = self.report(name, srs, arch, plan, code, tests, review, routes, ai, m)
        for rel, text in files.items():
            (root / rel).write_text(text, encoding="utf-8")
            self.log(f"wrote {rel}")
        self.writeMemory("docs", {"files": list(files), "endpoints_documented": len(routes),
                                  "llm_sections": bool(ai), "model": model})
        return f"{len(files)} documents, {len(routes)} endpoints documented" + (" · narrative by LLM" if ai else "")

    # ------------------------------------------------------------------ writers
    @staticmethod
    def readme(name, srs, c, tests, review, ai, model) -> str:
        mark = " 🧠" if ai else ""
        overview = ai["overview"] if ai else srs["summary"]
        features = ai["key_features"] if ai else [r["text"] for r in srs["functional"]]
        out = [f"# {c['emoji']} {name}", "", overview, "",
               "> Generated end-to-end by **AMSEA** (Autonomous Multi-Agent Software Engineering Assistant):",
               "> requirements → architecture → plan → code → tests → review → docs."
               + (f" Sections marked 🧠 were written by the open-source LLM `{model}`." if ai else ""), "",
               "| | |", "|---|---|",
               f"| Tests | **{tests.get('passed', 0)}/{tests.get('total', 0)} passing** |",
               f"| Code review | **{review.get('verdict', 'n/a').replace('_', ' ')}** (score {review.get('score', '-')}/100) |",
               "| Stack | FastAPI · SQLite · HTML/CSS/JS |"]
        if model:
            out.append(f"| LLM | {model} (via Ollama, no API key) |")
        out += ["", f"## Key features{mark}", "", *[f"- {x}" for x in features], ""]
        if ai:
            out += [f"## Using the app{mark}", "", *[f"{i}. {s}" for i, s in enumerate(ai["user_guide"], 1)], ""]
        out += ["## Quick start", "", "```bash", "pip install -r requirements.txt", "cd backend",
                "python -m uvicorn app:app --port 8001", "# open http://localhost:8001", "```", "",
                "Windows: double-click `run.bat`. Interactive API docs: http://localhost:8001/docs", "",
                "**Demo accounts**", "", "| Role | Email | Password |", "|---|---|---|",
                f"| Admin | `{c['demo']['admin']['email']}` | `{c['demo']['admin']['password']}` |",
                f"| User | `{c['demo']['user']['email']}` | `{c['demo']['user']['password']}` |", ""]
        if ai and ai["architecture_summary"]:
            out += [f"## Architecture{mark}", "", ai["architecture_summary"], "",
                    "Details: `docs/ARCHITECTURE.md` · API reference: `docs/API.md`", ""]
        out += ["## Project layout", "", "```",
                "backend/app.py        REST API + database layer",
                "index.html            Single-page frontend",
                "tests/test_app.py     Unit, integration and edge-case tests  (pytest -q tests/)",
                "docs/                 SRS, architecture, API, deployment, test & review reports", "```", "",
                "## Business rules", "", *[f"- {r}" for r in srs["business_rules"]], ""]
        if ai and (ai["limitations"] or ai["future_work"]):
            out += [f"## Limitations{mark}", "", *[f"- {x}" for x in ai["limitations"]], "",
                    f"## Future work{mark}", "", *[f"- {x}" for x in ai["future_work"]], ""]
        return "\n".join(out)

    @staticmethod
    def api_doc(name, routes, models, c) -> str:
        out = [f"# {name} — REST API Reference\n",
               "Base URL: `http://localhost:8001/api`. Authenticated endpoints expect "
               "`Authorization: Bearer <token>` (returned by `/auth/login` or `/auth/register`).\n",
               "Errors return JSON `{\"detail\": ...}` with status 401 (not logged in), 403 (forbidden), "
               "404 (not found), 409 (conflict / business rule), 422 (validation).\n",
               "## Endpoints\n", "| Method | Path | Auth | Description |", "|---|---|---|---|"]
        for r in routes:
            out.append(f"| `{r['method']}` | `{r['path']}` | {r['auth']} | {r['doc'].splitlines()[0] if r['doc'] else ''} |")
        out.append("")
        for r in routes:
            out.append(f"### `{r['method']} {r['path']}`\n")
            if r["doc"]:
                out.append(r["doc"] + "\n")
            out.append(f"- **Handler:** `{r['function']}()`  ·  **Auth:** {r['auth']}  ·  **Success:** `{r['status']}`")
            q = [p for p in r["params"] if p not in ("body", "item", "req") and "{" + p + "}" not in r["path"]]
            pp = [p for p in r["params"] if "{" + p + "}" in r["path"]]
            if pp:
                out.append(f"- **Path params:** {', '.join(f'`{p}`' for p in pp)}")
            if q:
                out.append(f"- **Query params:** {', '.join(f'`{p}`' for p in q)}")
            if r["body"]:
                out.append(f"- **Body:** `{r['body']}` (see schemas)")
            out.append("")
        out.append("## Schemas\n")
        for mname, fields in models.items():
            out.append(f"### {mname}\n\n```python\n" + "\n".join(fields) + "\n```\n")
        t = c["entity"]["table"]
        out.append(f"## Example\n\n```bash\ncurl -s http://localhost:8001/api/{t}\n"
                   f"curl -s -X POST http://localhost:8001/api/auth/login -H 'Content-Type: application/json' "
                   f"-d '{{\"email\":\"{c['demo']['user']['email']}\",\"password\":\"{c['demo']['user']['password']}\"}}'\n```\n")
        return "\n".join(out)

    @staticmethod
    def deployment(name, c) -> str:
        return f"""# Deployment Guide — {name}

## 1. Local (development)

```bash
python -m venv .venv
.venv\\Scripts\\activate          # Windows   (source .venv/bin/activate on Linux/macOS)
pip install -r requirements.txt
cd backend && python -m uvicorn app:app --reload --port 8001
```

## 2. Configuration (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `APP_DB_PATH` | `backend/app.db` | SQLite database file |
| `ADMIN_EMAIL` | `{c['demo']['admin']['email']}` | Seeded admin account |
| `ADMIN_PASSWORD` | `{c['demo']['admin']['password']}` | **Change in production** |
| `DEMO_EMAIL` / `DEMO_PASSWORD` | demo user | Seeded demo account |

The database and seed data are created automatically on first start.

## 3. Production

```bash
pip install -r requirements.txt gunicorn
cd backend
ADMIN_PASSWORD='<strong-secret>' gunicorn app:app -k uvicorn.workers.UvicornWorker -w 4 -b 0.0.0.0:8001
```

Put a reverse proxy (nginx / Caddy) in front for HTTPS.

## 4. Docker

```dockerfile
FROM python:3.12-slim
WORKDIR /app
COPY . .
RUN pip install --no-cache-dir -r requirements.txt
ENV APP_DB_PATH=/data/app.db
VOLUME /data
WORKDIR /app/backend
EXPOSE 8001
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8001"]
```

```bash
docker build -t {c['slug']} . && docker run -p 8001:8001 -v {c['slug']}_data:/data {c['slug']}
```

## 5. Scaling notes

- The API is stateless (sessions live in the DB) so it can run multiple workers/instances.
- For high write concurrency, migrate SQLite → PostgreSQL: the SQL is standard and parameterised.
- Run `pytest -q tests/` in CI (e.g. GitHub Actions) before every deploy.
"""

    @staticmethod
    def srs_doc(srs) -> str:
        o = [f"# Software Requirements Specification — {srs['project_name']}\n", f"## 1. Overview\n\n{srs['summary']}\n",
             "## 2. Objectives\n", *[f"- {x}" for x in srs["objectives"]], "",
             "## 3. Scope\n", "**In scope**", *[f"- {x}" for x in srs["scope"]["in"]], "",
             "**Out of scope**", *[f"- {x}" for x in srs["scope"]["out"]], "",
             "## 4. Actors\n", "| Actor | Description |", "|---|---|",
             *[f"| {a['name']} | {a['description']} |" for a in srs["actors"]], "",
             "## 5. Functional requirements\n", "| ID | Requirement | Priority | Source |", "|---|---|---|---|",
             *[f"| {r['id']} | {r['text']} | {r['priority']} | {r.get('source', '')} |" for r in srs["functional"]], "",
             "## 6. Non-functional requirements\n", "| ID | Category | Requirement | Source |", "|---|---|---|---|",
             *[f"| {r['id']} | {r['category']} | {r['text']} | {r['source']} |" for r in srs["non_functional"]], "",
             "## 7. Business rules\n", *[f"- {x}" for x in srs["business_rules"]], "",
             "## 8. Constraints\n", *[f"- {x}" for x in srs["constraints"]], "",
             "## 9. Assumptions (ambiguity resolution)\n", *[f"- {x}" for x in srs["assumptions"]], ""]
        return "\n".join(o)

    @staticmethod
    def arch_doc(arch, plan) -> str:
        db = arch["database"]
        er = ["erDiagram"]
        for t in db["tables"]:
            er.append(f"    {t['name'].upper()} {{")
            er += [f"        {ty} {col}" for col, ty, _ in t["columns"]]
            er.append("    }")
        for a, b, _ in db["relations"]:
            er.append(f"    {b.upper()} ||--o{{ {a.upper()} : has")
        o = ["# Architecture & Design\n", f"**Style:** {arch['style']}\n"]
        if arch.get("rationale"):
            o += [arch["rationale"], ""]
        o += ["## Components\n", "| Component | Technology | Responsibility |", "|---|---|---|",
              *[f"| {x['name']} | {x['tech']} | {x['responsibility']} |" for x in arch["components"]], "",
              "## Data model\n", "```mermaid", *er, "```\n"]
        for t in db["tables"]:
            o += [f"### `{t['name']}` — {t['purpose']}\n", "| Column | Type | Notes |", "|---|---|---|",
                  *[f"| {col} | {ty} | {n} |" for col, ty, n in t["columns"]], ""]
        if db.get("indexes"):
            o += ["### Indexes\n", "| Table | Column | Why |", "|---|---|---|",
                  *[f"| {i['table']} | {i['column']} | {i['reason']} |" for i in db["indexes"]], ""]
        o += ["## API contract\n", "| Method | Path | Access | Purpose |", "|---|---|---|---|",
              *[f"| {a['method']} | `{a['path']}` | {a['auth']} | {a['description']} |" for a in arch["api"]], ""]
        if arch.get("threats"):
            o += ["## Threat model\n", "| Threat | Mitigation |", "|---|---|",
                  *[f"| {t['threat']} | {t['mitigation']} |" for t in arch["threats"]], ""]
        o += ["## Security controls\n", *[f"- {s}" for s in arch["security"]], ""]
        if arch.get("scalability"):
            o += ["## Scalability\n", *[f"- {s}" for s in arch["scalability"]], ""]
        o.append("## Development plan\n")
        for ms in plan["milestones"]:
            o.append(f"### {ms['id']} · {ms['name']}  _({ms['phase']})_\n")
            o += [f"- **{t['id']}** {t['title']} — _{t['owner']}_, {t['estimate_h']}h"
                  + (f" (covers {', '.join(t['requirements'])})" if t["requirements"] else "") for t in ms["tasks"]]
            o.append("")
        return "\n".join(o)

    @staticmethod
    def test_doc(tests, arts) -> str:
        o = ["# Test Report\n",
             f"**Result:** {tests.get('passed', 0)}/{tests.get('total', 0)} passed · "
             f"{tests.get('failed', 0)} failed · {tests.get('errors', 0)} errors · {tests.get('seconds', 0)}s\n",
             f"**Requirements covered:** {', '.join(arts.get('covers', []))}\n"]
        if arts.get("plan"):
            o += ["## Test plan (designed by the Testing Agent's LLM)\n", "| Requirement | Type | Scenario |",
                  "|---|---|---|", *[f"| {p['requirement']} | {p['type']} | {p['scenario']} |" for p in arts["plan"]], ""]
        o += ["## Results\n", "| # | Test | Type | Covers | Result |", "|---|---|---|---|---|"]
        for i, c in enumerate(tests.get("cases", []), 1):
            mark = "✅ pass" if c["outcome"] == "passed" else "❌ " + c["outcome"]
            o.append(f"| {i} | `{c['name']}` | {c['kind']} | {', '.join(c['covers'])} | {mark} |")
        bad = [c for c in tests.get("cases", []) if c["outcome"] != "passed"]
        if bad:
            o.append("\n## Failures\n")
            o += [f"### {c['name']}\n```\n{c['message']}\n```" for c in bad]
        return "\n".join(o) + "\n"

    @staticmethod
    def review_doc(review) -> str:
        mt = review.get("metrics", {})
        o = ["# Code Review Report\n",
             f"**Verdict:** {review.get('verdict', '').replace('_', ' ').upper()} · **Score:** {review.get('score')}/100\n",
             f"- Functions analysed: {mt.get('functions')} · docstring coverage {mt.get('docstring_coverage')}%",
             f"- Requirements verified by passing tests: {mt.get('requirements_verified')}/{mt.get('requirements_total')}",
             f"- Findings by severity: {review.get('by_severity')}",
             f"- {review.get('gate', '')}\n"]
        if review.get("llm"):
            o += [f"## Reviewer summary ({review['llm']['model']})\n", review["llm"]["summary"], ""]
            if review["llm"]["strengths"]:
                o += ["**Strengths**", *[f"- {s}" for s in review["llm"]["strengths"]], ""]
        o += ["## Checks performed\n", *[f"- {c}" for c in review.get("checks", [])], "",
              "## Findings\n", "| Severity | Source | Category | Location | Issue | Suggestion |", "|---|---|---|---|---|---|"]
        for f in sorted(review.get("findings", []), key=lambda f: ["high", "medium", "low", "info"].index(f["severity"])):
            o.append(f"| {f['severity']} | {f.get('source', 'static')} | {f['category']} | {f['file']}:{f['line']} | "
                     f"{f['message']} | {f['suggestion']} |")
        if not review.get("findings"):
            o.append("| – | – | – | – | No issues found | – |")
        return "\n".join(o) + "\n"

    @staticmethod
    def report(name, srs, arch, plan, code, tests, review, routes, ai, mem) -> str:
        prov = mem.get("provenance") or []
        llm_steps = [p for p in prov if p["source"] == "llm"]
        model = next((p["model"] for p in llm_steps if p.get("model")), None)
        validator = (code.get("llm_code") or {}).get("validator")
        out = [f"# Project Report — {name}", "",
               f"_Generated {datetime.now():%Y-%m-%d %H:%M} by the AMSEA Documentation Agent._", "",
               "## 1. Problem statement", ai["overview"] if ai else srs["summary"], "",
               "## 2. Requirements",
               f"{len(srs['functional'])} functional and {len(srs['non_functional'])} non-functional requirements "
               "(see `SRS.md`). Business rules:", *[f"- {r}" for r in srs["business_rules"]], "",
               "## 3. Design",
               f"{arch['style']}. {len(arch['database']['tables'])} database tables and {len(routes)} REST endpoints "
               "(see `ARCHITECTURE.md`, `API.md`).", (ai or {}).get("architecture_summary", ""), "",
               "## 4. Plan",
               f"{len(plan['milestones'])} milestones / {plan['task_count']} tasks, ~{plan['total_estimate_h']} engineer-hours.", "",
               "## 5. Implementation",
               f"{len(code['files'])} source files, {code['loc']} lines."
               + (f" Business rules enforced by LLM-written code (`{validator['function']}`): "
                  + "; ".join(validator["rules"]) + "." if validator else ""), "",
               "## 6. Verification",
               f"{tests.get('passed', 0)}/{tests.get('total', 0)} automated tests passed (unit, integration and "
               f"LLM-designed edge cases) in {tests.get('seconds', 0)}s.", "",
               "## 7. Review",
               f"Verdict **{review.get('verdict', '').replace('_', ' ')}**, quality score **{review.get('score')}/100**.",
               (review.get("llm") or {}).get("summary", ""), "",
               "## 8. How the agents used the LLM",
               (f"{len(llm_steps)} reasoning steps were performed by the open-source model `{model}` (no API key)." if model
                else "The run used the offline engine."), "",
               "| Agent | Step | Produced by |", "|---|---|---|",
               *[f"| {p['agent']} | {p['step']} | {p['source']}{' (' + p['model'] + ')' if p.get('model') else ''} |"
                 for p in prov], "",
               "## 9. Deployment", "See `DEPLOYMENT.md` (local, Docker and production instructions)."]
        return "\n".join(out) + "\n"
