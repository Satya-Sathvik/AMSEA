"""Architecture Agent - SRS -> system architecture, database schema and API contract.

The schema and REST contract are derived mechanically from the LLM-designed data model (so the
code generator and test author always agree). The LLM makes the design decisions on top: the
architecture rationale, components, which database indexes to create (they are emitted into the
generated SQL), security threats with mitigations, and scalability notes.
"""
from __future__ import annotations

import re

from ..engine.backend_gen import SQL_TYPE
from ..engine.normalize import clean_list, clean_text, snake
from .base import Agent

ARCH_SCHEMA = {
    "type": "object",
    "properties": {
        "style": {"type": "string"}, "rationale": {"type": "string"},
        "components": {"type": "array", "minItems": 3, "maxItems": 5, "items": {
            "type": "object", "properties": {"name": {"type": "string"}, "technology": {"type": "string"},
                                             "responsibility": {"type": "string"}},
            "required": ["name", "technology", "responsibility"]}},
        "indexes": {"type": "array", "maxItems": 3, "items": {
            "type": "object", "properties": {"table": {"type": "string"}, "column": {"type": "string"},
                                             "reason": {"type": "string"}}, "required": ["table", "column", "reason"]}},
        "security_threats": {"type": "array", "minItems": 2, "maxItems": 5, "items": {
            "type": "object", "properties": {"threat": {"type": "string"}, "mitigation": {"type": "string"}},
            "required": ["threat", "mitigation"]}},
        "scalability_notes": {"type": "array", "maxItems": 3, "items": {"type": "string"}},
    },
    "required": ["style", "rationale", "components", "indexes", "security_threats", "scalability_notes"],
}
ARCH_SHAPE = """{"style": "<the architecture style you choose>", "rationale": "<why it fits these requirements, 2-4 sentences>",
 "components": [{"name": "<component name>", "technology": "<its technology>", "responsibility": "<what this component does>"}],
 "indexes": [{"table": "<a table from the list>", "column": "<a column of that table>", "reason": "<which API query this speeds up>"}],
 "security_threats": [{"threat": "<a realistic threat to this app>", "mitigation": "<how this design prevents it>"}],
 "scalability_notes": ["<how this app can grow to more users>"]}"""
TASK_ARCH = """Make and document the architecture decisions for this system. The tables and REST endpoints below are
fixed by the code generator; reason about them.
- style and rationale: the architecture style and why it fits these requirements (2-4 sentences).
- components: 3-5 main components with technology and responsibility.
- indexes: up to 3 database indexes that speed up the queries these endpoints run. Use only the listed tables
  and columns, never the id column.
- security_threats: 3-5 realistic threats to THIS application and the mitigation for each.
- scalability_notes: 2-3 short notes."""


class ArchitectureAgent(Agent):
    agentId = "architecture"
    title = "Architecture Agent"
    persona = "You are a pragmatic software architect who designs simple, secure, maintainable web systems."

    def run(self) -> str:
        srs = self.readMemory("requirements")
        spec = srs["spec"]
        ent, tx = spec["entity"], spec["transaction"]
        name = srs["project_name"]
        slug = re.sub(r"[^a-z0-9]+", "", name.lower()) or "app"
        one = snake(ent["name"])
        write_role = "admin" if tx or spec["key"] in ("blog", "generic") else "user"

        entity = {**ent, "class": ent["name"], "table": ent["plural"], "singular": one,
                  "label": ent["plural"].replace("_", " ").title(), "seed": spec.get("seed") or []}
        transaction = None
        if tx:
            tone = snake(tx["name"])
            transaction = {**tx, "class": tx["name"], "table": tx["plural"], "singular": tone,
                           "label": tx["plural"].replace("_", " ").title(), "fk": f"{one}_id"}

        # ------------------------------------------------------------ DB schema (deterministic)
        tables = [
            {"name": "users", "purpose": "Accounts for all roles", "columns": [
                ("id", "INTEGER", "PK"), ("email", "TEXT", "UNIQUE NOT NULL"), ("name", "TEXT", "NOT NULL"),
                ("password_hash", "TEXT", "PBKDF2-SHA256"), ("salt", "TEXT", "per-user"),
                ("is_admin", "INTEGER", "role flag"), ("created_at", "TEXT", "ISO-8601")]},
            {"name": "sessions", "purpose": "Bearer-token sessions", "columns": [
                ("token", "TEXT", "PK"), ("user_id", "INTEGER", "FK -> users.id"), ("created_at", "TEXT", "")]},
            {"name": entity["table"], "purpose": f"{ent['name']} catalogue", "columns":
                [("id", "INTEGER", "PK")] +
                [(f["name"], SQL_TYPE[f["type"]], ("NOT NULL" if f["required"] else "nullable")
                  + (" · capacity (>= 0)" if f["name"] == ent["capacity"] else ""))
                 for f in ent["fields"]] + [("created_at", "TEXT", "")]},
        ]
        relations = [("sessions", "users", "many-to-one")]
        if transaction:
            tables.append({"name": transaction["table"], "purpose": f"{tx['name']} records", "columns": [
                ("id", "INTEGER", "PK"), ("user_id", "INTEGER", "FK -> users.id"),
                (transaction["fk"], "INTEGER", f"FK -> {entity['table']}.id"),
                ("quantity", "INTEGER", "CHECK > 0"), ("total_price", "REAL", "server-computed")]
                + [(f["name"], "TEXT", "NOT NULL") for f in tx["extra"]]
                + [("status", "TEXT", "active | cancelled"), ("created_at", "TEXT", "")]})
            relations += [(transaction["table"], "users", "many-to-one"),
                          (transaction["table"], entity["table"], "many-to-one")]

        # ------------------------------------------------------------ API contract (deterministic)
        t, w = entity["table"], ("Admin" if write_role == "admin" else "User")
        api = [
            ("GET", "/api/health", "Public", "Liveness probe"),
            ("POST", "/api/auth/register", "Public", "Create account, returns token"),
            ("POST", "/api/auth/login", "Public", "Log in, returns token"),
            ("POST", "/api/auth/logout", "User", "Invalidate token"),
            ("GET", "/api/auth/me", "User", "Current user"),
            ("GET", "/api/categories", "Public", f"Distinct {ent['category']} values"),
            ("GET", f"/api/{t}", "Public", f"List/search {t} (?q=&category=)"),
            ("GET", f"/api/{t}/{{id}}", "Public", f"Get one {one}"),
            ("POST", f"/api/{t}", w, f"Create {one}"),
            ("PUT", f"/api/{t}/{{id}}", w, f"Update {one}"),
            ("DELETE", f"/api/{t}/{{id}}", w, f"Delete {one}"),
        ]
        if transaction:
            tt = transaction["table"]
            api += [("POST", f"/api/{tt}", "User", f"Create {transaction['singular']} (atomic capacity check)"),
                    ("GET", f"/api/{tt}", "User", f"My {tt} (?all=true for admin)"),
                    ("DELETE", f"/api/{tt}/{{id}}", "Owner/Admin", "Cancel and release capacity")]
        api.append(("GET", "/api/stats", "Admin", "Dashboard counters"))

        # ------------------------------------------------------------ design decisions (LLM)
        cols = {tb["name"]: [c[0] for c in tb["columns"]] for tb in tables}
        queries = [f"- list {t}: WHERE {ent['title']} LIKE ? AND {ent['category']} = ?",
                   f"- categories: SELECT DISTINCT {ent['category']} FROM {t}"]
        if transaction:
            queries += [f"- my {transaction['table']}: WHERE user_id = ? ORDER BY id DESC",
                        f"- delete {one}: COUNT active {transaction['table']} WHERE {transaction['fk']} = ?"]
        design = self.think(
            "architecture design", TASK_ARCH,
            {"System summary": srs["summary"],
             "Non-functional requirements": "\n".join(f"- {n['category']}: {n['text']}" for n in srs["non_functional"]),
             "Tables (fixed)": "\n".join(f"- {tb['name']}({', '.join(cols[tb['name']])})" for tb in tables),
             "REST endpoints (fixed)": "\n".join(f"- {m} {p} [{a}]" for m, p, a, _ in api),
             "Queries the API runs": "\n".join(queries)},
            ARCH_SCHEMA, ARCH_SHAPE, normalize=lambda d: normalize_arch(d, cols),
            fallback=lambda: offline_design(entity, transaction), max_tokens=900)

        dom = slug + ".com"
        contract = {
            "app_name": name, "slug": slug, "emoji": spec["emoji"], "tagline": spec["tagline"],
            "hero": spec["hero"], "theme": spec["theme"], "write_role": write_role,
            "entity": entity, "transaction": transaction,
            "indexes": [(i["table"], i["column"]) for i in design["indexes"]],
            "demo": {"admin": {"email": f"admin@{dom}", "password": "admin123"},
                     "user": {"email": f"user@{dom}", "password": "user123"}},
        }
        arch = {
            "style": design["style"],
            "rationale": design["rationale"],
            "components": design["components"],
            "tech_stack": {"backend": "FastAPI / Python 3.10+", "database": "SQLite 3",
                           "frontend": "HTML/CSS/JavaScript (ES2020)", "testing": "pytest + FastAPI TestClient",
                           "server": "uvicorn (ASGI)"},
            "database": {"tables": tables, "relations": relations, "indexes": design["indexes"]},
            "api": [{"method": m, "path": p, "auth": a, "description": d} for m, p, a, d in api],
            "threats": design["security_threats"],
            "security": ["Parameterised SQL everywhere (no string-built queries)",
                         "Constant-time password hash comparison", "Role checks via FastAPI dependencies",
                         "Pydantic validation on every request body", "HTML-escaping of all rendered data"],
            "scalability": design["scalability_notes"],
            "file_layout": ["backend/app.py", "index.html", "tests/test_app.py", "requirements.txt",
                            "README.md", "docs/*.md"],
            "contract": contract,
        }
        self.writeMemory("architecture", arch)
        return (f"{len(tables)} tables, {len(api)} endpoints, {len(design['indexes'])} indexes, "
                f"{len(design['security_threats'])} threats analysed")


def normalize_arch(d: dict, cols: dict[str, list[str]]) -> dict:
    style = clean_text(d.get("style"), 120)
    if not style:
        raise ValueError("style is missing")
    comps = []
    for c in d.get("components") or []:
        if isinstance(c, dict):
            n, t, r = (clean_text(c.get(k), 160) for k in ("name", "technology", "responsibility"))
            if n and t and r:
                comps.append({"name": n, "tech": t, "responsibility": r})
    if len(comps) < 3:
        raise ValueError("give at least 3 components, each with name, technology and responsibility")
    indexes, seen = [], {("users", "email"), ("sessions", "token")}
    for i in d.get("indexes") or []:
        if not isinstance(i, dict):
            continue
        t, c = snake(i.get("table")), snake(i.get("column"))
        if t in cols and c in cols[t] and c != "id" and (t, c) not in seen:
            indexes.append({"table": t, "column": c, "reason": clean_text(i.get("reason"), 160)})
            seen.add((t, c))
    threats = []
    for th in d.get("security_threats") or []:
        if isinstance(th, dict):
            a, b = clean_text(th.get("threat"), 140), clean_text(th.get("mitigation"), 200)
            if a and b:
                threats.append({"threat": a, "mitigation": b})
    if len(threats) < 2:
        raise ValueError("give at least 2 security threats, each with a mitigation")
    return {"style": style, "rationale": clean_text(d.get("rationale"), 700), "components": comps,
            "indexes": indexes[:3], "security_threats": threats[:5],
            "scalability_notes": clean_list(d.get("scalability_notes"), 200, 3, 8)}


def offline_design(entity: dict, transaction: dict | None) -> dict:
    idx = [{"table": entity["table"], "column": entity["category"], "reason": "catalogue filter chips"}]
    if transaction:
        idx += [{"table": transaction["table"], "column": "user_id", "reason": "'my records' query"},
                {"table": transaction["table"], "column": transaction["fk"], "reason": "active-record check on delete"}]
    return {
        "style": "Three-tier client-server: SPA frontend -> REST API -> relational database",
        "rationale": "A single-page frontend talking to a stateless REST API keeps the UI responsive and the "
                     "business rules in one place, while SQLite gives transactional storage with zero setup.",
        "components": [
            {"name": "Frontend (index.html)", "tech": "HTML5, CSS3, vanilla JS (no build step)",
             "responsibility": "Catalogue browsing, search/filter, auth dialogs, transactions, admin console"},
            {"name": "REST API (backend/app.py)", "tech": "Python, FastAPI, Pydantic",
             "responsibility": "Validation, authentication, authorisation, business rules"},
            {"name": "Persistence", "tech": "SQLite via stdlib sqlite3 (swappable for PostgreSQL)",
             "responsibility": "Durable storage, FK + CHECK constraints"},
            {"name": "Auth module", "tech": "PBKDF2-SHA256 + bearer tokens",
             "responsibility": "Registration, login, sessions, role checks"}],
        "indexes": idx,
        "security_threats": [{"threat": "SQL injection", "mitigation": "Parameterised queries only"},
                             {"threat": "Stolen passwords", "mitigation": "Salted PBKDF2 hashes"},
                             {"threat": "Cross-site scripting", "mitigation": "All rendered data HTML-escaped"}],
        "scalability_notes": ["Stateless API; sessions live in the database"],
    }
