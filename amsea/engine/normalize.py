"""Validators for LLM answers.

The agents' decisions come from the LLM. These functions only check and repair the *shape* of
its answers (legal identifiers, types the code generator supports, values in range) so a small
open-source model cannot break the generated application. Anything unusable raises ValueError;
the agent sends that message back to the LLM and asks for a corrected answer.
"""
from __future__ import annotations

import ast
import datetime as dt
import json
import keyword
import re
import subprocess
import sys
import tempfile
import textwrap
from pathlib import Path

from .domains import singular

FIELD_TYPES = ("str", "text", "int", "float", "date", "datetime")
NFR_CATEGORIES = ("Performance", "Security", "Scalability", "Usability", "Reliability", "Maintainability")
SQL_KEYWORDS = set("""abort action add after all alter always analyze and as asc attach autoincrement before begin
between by cascade case cast check collate column commit conflict constraint create cross current current_date
current_time current_timestamp database default deferrable deferred delete desc detach distinct do drop each else end
escape except exclude exclusive exists explain fail filter first following for foreign from full generated glob group
groups having if ignore immediate in index indexed initially inner insert instead intersect into is isnull join key last
left like limit match materialized natural no not nothing notnull null nulls of offset on or order others outer over
partition plan pragma preceding primary query raise range recursive references regexp reindex release rename replace
restrict returning right rollback row rows savepoint select set table temp temporary then ties to transaction trigger
unbounded union unique update using vacuum values view virtual when where window with without""".split())
PYDANTIC_RESERVED = {"json", "dict", "copy", "schema", "fields", "construct", "validate", "parse_obj", "parse_raw",
                     "from_orm", "schema_json", "update_forward_refs", "model_config", "model_fields"}
RESERVED = SQL_KEYWORDS | set(keyword.kwlist) | PYDANTIC_RESERVED


# ---------------------------------------------------------------------------- small helpers
def snake(text: str) -> str:
    s = re.sub(r"(?<=[a-z0-9])(?=[A-Z])", "_", str(text or "").strip())
    s = re.sub(r"[^0-9a-zA-Z]+", "_", s).strip("_").lower()
    if s and s[0].isdigit():
        s = "n_" + s
    return s[:32]


def safe_ident(text: str) -> str:
    s = snake(text)
    return f"{s}_value" if s in RESERVED else s


def pascal(text: str) -> str:
    parts = re.findall(r"[A-Za-z0-9]+", str(text or ""))
    out = "".join(p[:1].upper() + p[1:] for p in parts)
    return out if out[:1].isalpha() else ""


def singular_class(text: str) -> str:
    words = snake(text).split("_")
    if not words or not words[0]:
        return ""
    words[-1] = singular(words[-1])
    return pascal(" ".join(words))[:28]


def pluralize(word: str) -> str:
    if re.search(r"[^aeiou]y$", word):
        return word[:-1] + "ies"
    if re.search(r"(s|x|z|ch|sh)$", word):
        return word + "es"
    return word + "s"


def clean_text(value, limit: int) -> str:
    s = re.sub(r"\s+", " ", str(value or "")).strip().strip('"').strip()
    if len(s) > limit:
        s = s[:limit].rsplit(" ", 1)[0].rstrip(",;:") + "…"
    return s


def clean_list(values, limit: int, max_items: int, min_len: int = 3) -> list[str]:
    """Cleaned, de-duplicated list. Near-duplicates (same first 7 words - a common small-model
    repetition pattern) are dropped too."""
    out, seen, stems = [], set(), set()
    for v in values or []:
        s = clean_text(v, limit)
        words = s.lower().split()
        stem = " ".join(words[:7]) if len(words) > 7 else None
        if len(s) >= min_len and s.lower() not in seen and (stem is None or stem not in stems):
            out.append(s)
            seen.add(s.lower())
            if stem:
                stems.add(stem)
    return out[:max_items]


def clean_emoji(value) -> str | None:
    s = str(value or "").strip()
    if not s:
        return None
    token = s.split()[0]
    if re.search(r"[A-Za-z0-9]", token):
        return None
    return token[:16]


def clean_color(value) -> str | None:
    s = str(value or "").strip()
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", s):
        return None
    r, g, b = (int(s[i:i + 2], 16) / 255 for i in (1, 3, 5))
    luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
    return s.lower() if luminance < 0.62 else None   # must stay readable behind white text


def brand_name(value) -> str:
    raw = re.sub(r"[^A-Za-z0-9 ]", " ", str(value or "")).strip()
    if not raw:
        return ""
    name = raw.replace(" ", "") if " " not in raw.strip() else pascal(raw)
    return name[:24] if name[:1].isalpha() else ""


# ---------------------------------------------------------------------------- data model
def _field(name, type_, label, required=True):
    return {"name": name, "type": type_, "label": label, "required": required}


def normalize_model(d: dict, domain: dict | None, name_hint: str | None) -> dict:
    """LLM data-model answer -> the spec the architecture/code generators consume."""
    if not isinstance(d, dict):
        raise ValueError("answer must be a JSON object")
    ent = d.get("entity") or {}
    cls = singular_class(ent.get("name"))
    if not cls:
        raise ValueError("entity.name is missing")
    if snake(cls) in ("user", "session"):
        cls += "Record"
    one = snake(cls)
    fields, seen = [], set()
    for f in ent.get("fields") or []:
        if not isinstance(f, dict):
            continue
        n = safe_ident(f.get("name", ""))
        if (not n or n in seen or n in ("id", "emoji", "created_at", "updated_at")
                or n.endswith("_id") or n == one):
            continue
        t = f.get("type") if f.get("type") in FIELD_TYPES else "str"
        fields.append(_field(n, t, clean_text(f.get("label"), 40) or n.replace("_", " ").title(), t != "text"))
        seen.add(n)
        if len(fields) == 8:
            break
    if not fields:
        raise ValueError("entity.fields has no usable fields (do not use id, *_id or timestamps)")

    def find(name, types):
        n = safe_ident(name or "")
        return next((f for f in fields if f["name"] == n and f["type"] in types), None)

    def first(pred):
        return next((f for f in fields if pred(f)), None)

    title = find(ent.get("title_field"), ("str", "text")) or first(lambda f: f["type"] == "str")
    if title is None:
        title = _field("name", "str", "Name")
        fields.insert(0, title)
    title["type"], title["required"] = "str", True
    category = find(ent.get("category_field"), ("str",))
    if category is None or category is title:
        category = first(lambda f: f["type"] == "str" and f is not title)
    if category is None:
        category = _field("category", "str", "Category")
        fields.insert(1, category)

    def pick(raw, types, pattern):
        f = find(raw, types) if raw else None
        if f is None:
            f = first(lambda x: x["type"] in types and re.search(pattern, x["name"]))
        return None if f in (title, category) else f

    price = pick(ent.get("price_field"), ("float", "int"), r"price|fee|cost|rate|fare|charge|amount")
    if price:
        price["type"], price["required"] = "float", True
    capacity = pick(ent.get("capacity_field"), ("int",),
                    r"stock|avail|seat|slot|cop(y|ies)|capacity|quantit|unit|ticket|room|spot|remaining|left|inventory")
    if capacity is price:
        capacity = None
    has_tx = bool(d.get("has_transaction")) and bool((d.get("transaction") or {}).get("name"))
    if has_tx and capacity is None:
        capacity = _field("available_units", "int", "Available Units")
        fields.append(capacity)
    if capacity:
        capacity["required"] = True
    if len(fields) < 3:
        fields.append(_field("description", "text", "Description", False))
    fields.append(_field("emoji", "str", "Icon", False))
    special = {id(x) for x in (title, category, price, capacity) if x}
    meta = [f["name"] for f in fields if id(f) not in special and f["name"] != "emoji"
            and f["type"] in ("str", "date", "datetime", "text")][:2]

    plural = safe_ident(ent.get("plural") or "")
    if not plural or plural in (one, "users", "sessions") or not plural.isidentifier():
        plural = pluralize(one)
    if plural in RESERVED or plural in ("users", "sessions"):
        plural = f"{one}_list"

    tx = None
    if has_tx:
        t = d["transaction"]
        tcls = singular_class(t.get("name")) or "Booking"
        if tcls == cls or snake(tcls) in ("user", "session"):
            tcls += "Request"
        tplural = safe_ident(t.get("plural") or "")
        if not tplural or tplural in (plural, "users", "sessions", snake(tcls)) or tplural in RESERVED:
            tplural = pluralize(snake(tcls))
        fk = f"{one}_id"
        extra, used = [], {"id", "user_id", fk, "quantity", "total_price", "status", "created_at"}
        for f in t.get("extra_fields") or []:
            if not isinstance(f, dict):
                continue
            n = safe_ident(f.get("name", ""))
            if n and n not in used and not n.endswith("_id"):
                ft = "date" if f.get("type") == "date" or n.endswith("date") else "str"
                extra.append(_field(n, ft, clean_text(f.get("label"), 30) or n.replace("_", " ").title()))
                used.add(n)
            if len(extra) == 2:
                break
        tx = {"name": tcls, "plural": tplural, "verb": clean_text(t.get("action_verb"), 24) or "Book",
              "qty_label": clean_text(t.get("quantity_label"), 20) or "Quantity", "extra": extra}

    dom = domain or {}
    theme = dom.get("theme", {})
    return {
        "key": dom.get("key", "custom"),
        "name": name_hint or brand_name(d.get("app_name")) or f"{cls}Hub",
        "emoji": clean_emoji(d.get("emoji")) or dom.get("emoji") or "🧩",
        "tagline": clean_text(d.get("tagline"), 90) or f"Everything about {plural.replace('_', ' ')} in one place",
        "hero": clean_text(d.get("hero_title"), 60) or f"Explore {plural.replace('_', ' ')}",
        "theme": {"primary": clean_color(d.get("primary_color")) or theme.get("primary", "#2563eb"),
                  "accent": clean_color(d.get("accent_color")) or theme.get("accent", "#7c3aed"),
                  "dark": bool(d.get("dark_theme"))},
        "actors": [clean_text(d.get("customer_role"), 24).title() or "Customer",
                   clean_text(d.get("admin_role"), 24).title() or "Admin"],
        "entity": {"name": cls, "plural": plural, "title": title["name"], "category": category["name"],
                   "price": price["name"] if price else None, "capacity": capacity["name"] if capacity else None,
                   "meta": meta, "fields": fields},
        "transaction": tx, "rules": [], "frs": [], "seed": [],
    }


def model_summary(spec: dict) -> str:
    e, t = spec["entity"], spec["transaction"]
    lines = [f"App: {spec['name']} — {spec['tagline']}",
             f"Main entity {e['name']} (table {e['plural']}): " + ", ".join(
                 f"{f['name']} {f['type']}" for f in e["fields"] if f["name"] != "emoji"),
             f"Card title: {e['title']}; filter by: {e['category']}; price: {e['price'] or 'none'}; "
             f"capacity: {e['capacity'] or 'unlimited'}",
             f"Roles: {spec['actors'][0]} and {spec['actors'][1]}"]
    if t:
        lines.append(f"Transaction: {t['name']} (users '{t['verb']}', quantity counts {t['qty_label']}"
                     + (", extra fields: " + ", ".join(f['name'] for f in t["extra"]) if t["extra"] else "") + ")")
    else:
        lines.append("No booking/ordering transaction.")
    return "\n".join(lines)


# ---------------------------------------------------------------------------- sample data
def _coerce(value, f: dict, i: int, capacity: str | None, emoji_default: str):
    t, n = f["type"], f["name"]
    if n == "emoji":
        return clean_emoji(value) or emoji_default
    if t == "text":
        return clean_text(value, 1000) or None
    if t == "str":
        s = clean_text(value, 200)
        if not s:
            raise ValueError(f"'{n}' is empty")
        return s
    if t == "int":
        v = int(float(value))
        v = max(0, min(v, 10 ** 9))
        return v if (v > 0 or n != capacity) else 10 + 5 * i
    if t == "float":
        return round(max(0.0, min(float(value), 1e12)), 2)
    if t == "date":
        s = str(value or "").strip()[:10]
        try:
            dt.date.fromisoformat(s)
            return s
        except ValueError:
            return f"2027-{i % 12 + 1:02d}-{(i * 3) % 27 + 1:02d}"
    if t == "datetime":
        s = str(value or "").strip().replace("T", " ")[:16]
        try:
            dt.datetime.strptime(s, "%Y-%m-%d %H:%M")
            return s
        except ValueError:
            return f"2027-{i % 12 + 1:02d}-{(i * 3) % 27 + 1:02d} {10 + i % 10}:30"
    return value


def normalize_seed(d, entity: dict, emoji_default: str) -> list[list]:
    rows_raw = d.get("records") if isinstance(d, dict) else d
    rows, titles = [], set()
    t_idx = [f["name"] for f in entity["fields"]].index(entity["title"])
    for i, r in enumerate(rows_raw or []):
        if not isinstance(r, dict):
            continue
        try:
            row = [_coerce(r.get(f["name"]), f, i, entity["capacity"], emoji_default) for f in entity["fields"]]
        except (TypeError, ValueError):
            continue
        key = str(row[t_idx]).lower()
        if key not in titles:
            titles.add(key)
            rows.append(row)
    if len(rows) < 4:
        raise ValueError(f"only {len(rows)} usable records; need at least 4 with every field filled with the right type")
    return rows[:8]


def synth_seed(entity: dict, emoji_default: str, n: int = 6) -> list[list]:
    """Offline fallback sample data for any field layout."""
    cats = ["General", "Premium", "Standard"]
    emojis = ["📦", "⭐", "🔷", "🟢", "📌", "🎯"]
    rows = []
    for i in range(n):
        row = []
        for f in entity["fields"]:
            if f["name"] == "emoji":
                row.append(emojis[i % 6])
            elif f["name"] == entity["title"]:
                row.append(f"{entity['name']} {chr(65 + i)}")
            elif f["name"] == entity["category"]:
                row.append(cats[i % 3])
            else:
                row.append(_coerce({"int": 10 + 5 * i, "float": 9.99 + 5 * i, "date": "x", "datetime": "x",
                                    "text": f"Sample {entity['name'].lower()} {i + 1}"}.get(f["type"], f"Value {i + 1}"),
                                   f, i, entity["capacity"], emoji_default))
        rows.append(row)
    return rows


# ---------------------------------------------------------------------------- LLM-written code
ALLOWED_IMPORTS = {"re", "datetime", "math", "string", "decimal"}
FORBIDDEN_NAMES = {"eval", "exec", "compile", "open", "__import__", "globals", "locals", "vars", "getattr",
                   "setattr", "delattr", "input", "breakpoint", "exit", "quit", "help", "os", "sys", "subprocess"}


def extract_code(text: str) -> str:
    """The function from an LLM answer: the fenced ```python block containing a def (or the raw text)."""
    blocks = re.findall(r"```[a-zA-Z]*[ \t]*\r?\n(.*?)```", str(text or ""), re.S)
    if not blocks:
        m = re.search(r"```[a-zA-Z]*[ \t]*\r?\n(.*)", str(text or ""), re.S)     # unterminated fence
        blocks = [m.group(1)] if m else [str(text or "")]
    return next((b for b in blocks if "def " in b), blocks[0]).strip()


def rules_from_code(code: str) -> list[str]:
    """Human-readable rules = the error messages the function can return."""
    msgs = []
    for node in ast.walk(ast.parse(code)):
        args = []
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr in ("append", "extend"):
            args = node.args[:1]
        elif isinstance(node, ast.Return) and isinstance(node.value, ast.List):
            args = node.value.elts
        for a in args:
            if isinstance(a, ast.Constant) and isinstance(a.value, str):
                msgs.append(a.value)
            elif isinstance(a, ast.JoinedStr):
                msgs.append("".join(v.value if isinstance(v, ast.Constant) else "…" for v in a.values))
    return clean_list(msgs, 160, 6, 4)


def _prepend(fn: ast.FunctionDef, stmts: list) -> None:
    """Insert statements at the top of a function body, after its docstring."""
    if not stmts:
        return
    has_doc = (fn.body and isinstance(fn.body[0], ast.Expr) and isinstance(fn.body[0].value, ast.Constant)
               and isinstance(fn.body[0].value.value, str))
    i = 1 if has_doc else 0
    fn.body[i:i] = stmts


def _missing_imports(fn: ast.FunctionDef) -> list:
    """Like a linter's autofix: add imports for standard-library names the code uses but never imported."""
    loaded = {n.id for n in ast.walk(fn) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Load)}
    bound = {a.arg for a in fn.args.args} | {n.id for n in ast.walk(fn) if isinstance(n, ast.Name)
                                            and isinstance(n.ctx, ast.Store)}
    for node in ast.walk(fn):
        if isinstance(node, ast.Import):
            bound |= {(a.asname or a.name).split(".")[0] for a in node.names}
        elif isinstance(node, ast.ImportFrom):
            bound |= {a.asname or a.name for a in node.names}
    attrs = {n.attr for n in ast.walk(fn) if isinstance(n, ast.Attribute) and isinstance(n.value, ast.Name)
             and n.value.id == "datetime"}
    fixes = []
    if "datetime" in loaded and "datetime" not in bound:
        fixes.append("import datetime" if attrs & {"datetime", "date", "time", "timedelta", "timezone"}
                     else "from datetime import datetime")
    for name, stmt in (("date", "from datetime import date"), ("timedelta", "from datetime import timedelta"),
                       ("re", "import re"), ("math", "import math")):
        if name in loaded and name not in bound:
            fixes.append(stmt)
    return [ast.parse(s).body[0] for s in fixes]


def _undefined_names(fn: ast.FunctionDef) -> set[str]:
    """Names read but never defined - would raise NameError on some branch the sandbox may not reach."""
    import builtins
    bound = {a.arg for a in fn.args.args} | set(dir(builtins))
    for node in ast.walk(fn):
        if isinstance(node, ast.Name) and isinstance(node.ctx, (ast.Store, ast.Del)):
            bound.add(node.id)
        elif isinstance(node, ast.Import):
            bound |= {(a.asname or a.name).split(".")[0] for a in node.names}
        elif isinstance(node, ast.ImportFrom):
            bound |= {a.asname or a.name for a in node.names}
        elif isinstance(node, (ast.FunctionDef, ast.ClassDef)):
            bound.add(node.name)
        elif isinstance(node, ast.ExceptHandler) and node.name:
            bound.add(node.name)
        elif isinstance(node, ast.arg):
            bound.add(node.arg)
    return {n.id for n in ast.walk(fn) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Load)} - bound


def check_validator(code: str, fname: str, valid: list[dict], probes: list[dict]) -> str:
    """Static safety checks + execution in an isolated subprocess. Returns the cleaned code."""
    code = re.sub(r"^\s*```(?:python)?\s*|\s*```\s*$", "", textwrap.dedent(str(code or "")).strip())
    try:
        tree = ast.parse(code)
    except SyntaxError as exc:
        raise ValueError(f"syntax error on line {exc.lineno}: {exc.msg}") from None
    funcs = [n for n in tree.body if isinstance(n, ast.FunctionDef)]
    if len(funcs) != 1:
        raise ValueError("write exactly one function")
    fn = funcs[0]
    imports = []
    for node in tree.body:
        if node is fn or (isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant)):
            continue
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            imports.append(node)
            continue
        raise ValueError("define only the function; put any constants inside it")
    if len(fn.args.args) != 1:
        raise ValueError("the function must take exactly one argument: data")
    fn.name = fname
    _prepend(fn, imports)                # keep imports local so they cannot shadow names in app.py
    _prepend(fn, _missing_imports(fn))   # auto-fix: stdlib modules used without importing them
    fn.decorator_list = []
    undefined = _undefined_names(fn)
    if undefined:
        raise ValueError(f"the function uses undefined name(s) {sorted(undefined)}; it only receives `data` "
                         f"(no database or other variables are available)")
    for node in ast.walk(fn):
        mods = ([a.name for a in node.names] if isinstance(node, ast.Import)
                else [node.module or ""] if isinstance(node, ast.ImportFrom) else [])
        for m in mods:
            if m.split(".")[0] not in ALLOWED_IMPORTS:
                raise ValueError(f"import of '{m}' is not allowed; only {sorted(ALLOWED_IMPORTS)}")
        if isinstance(node, ast.Name) and node.id in FORBIDDEN_NAMES:
            raise ValueError(f"'{node.id}' is not allowed")
        if isinstance(node, ast.Attribute) and node.attr.startswith("__"):
            raise ValueError("dunder attribute access is not allowed")
        if isinstance(node, (ast.Global, ast.Nonlocal, ast.AsyncFunctionDef)):
            raise ValueError("global/nonlocal/async are not allowed")
    clean = ast.unparse(ast.fix_missing_locations(ast.Module(body=[fn], type_ignores=[])))
    if clean.count("\n") > 80:
        raise ValueError("the function is too long (max 80 lines)")
    harness = clean + textwrap.dedent(f"""

        import json, sys
        results = []
        for record in json.loads(sys.stdin.read()):
            try:
                out = {fname}(dict(record))
            except Exception as exc:
                print(json.dumps({{"crash": type(exc).__name__ + ": " + str(exc), "record": record}}))
                sys.exit(3)
            if not isinstance(out, list) or not all(isinstance(m, str) for m in out):
                print(json.dumps({{"crash": "returned " + repr(out)[:80] + " instead of a list of strings", "record": record}}))
                sys.exit(3)
            results.append(out)
        print(json.dumps({{"results": results}}))
        """)
    with tempfile.TemporaryDirectory() as tmp:
        script = Path(tmp) / "check_rules.py"
        script.write_text(harness, encoding="utf-8")
        try:
            proc = subprocess.run([sys.executable, "-I", str(script)], input=json.dumps(valid + probes),
                                  capture_output=True, text=True, timeout=10, encoding="utf-8")
        except subprocess.TimeoutExpired:
            raise ValueError("the function did not finish within 10 s (infinite loop?)") from None
    last = (proc.stdout.strip().splitlines() or ["{}"])[-1]
    try:
        out = json.loads(last)
    except json.JSONDecodeError:
        err = (proc.stderr.strip().splitlines() or ["unknown error"])[-1]
        raise ValueError(f"the function failed to run: {err}") from None
    if "crash" in out:
        raise ValueError(f"the function raised {out['crash']} for input {json.dumps(out['record'], ensure_ascii=False)}"
                         " - it must never raise; return an error message instead")
    for record, msgs in zip(valid, out["results"]):
        if msgs:
            raise ValueError(f"it rejected this VALID record {json.dumps(record, ensure_ascii=False)} "
                             f"with {msgs}; relax that rule")
    return clean


def probe_records(entity: dict, base: dict) -> list[dict]:
    """Inputs that pass the API's schema validation but are unusual - the rules must not crash on them."""
    probes = []
    for f in entity["fields"]:
        t, n = f["type"], f["name"]
        variants = {"str": ["x", "Z" * 200], "text": [None, ""], "int": [0, 10 ** 9], "float": [0.0, 1e12],
                    "date": ["2027-02-30", "1999-01-01"], "datetime": ["2027-01-01 25:99", "2027-12-31T23:59"]}[t]
        if not f["required"] and t != "text":
            variants = [None] + variants
        for v in variants:
            probes.append({**base, n: v})
    return probes
