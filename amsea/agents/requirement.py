"""Requirement Analysis Agent - plain-language prompt -> formal SRS in shared memory.

LLM steps:
  1. "data model"   - the LLM designs the main entity, the transaction and the app's branding.
  2. "requirements" - the LLM writes functional / non-functional requirements, business rules,
                      assumptions and scope, conditioned on the data model from step 1.
The AMSEA knowledge base is used as retrieved reference material in the prompt (RAG).
The rule-based offline engine is only a fallback (never used in 'required' mode).
"""
from __future__ import annotations

import copy
import json
import re

from ..engine.domains import DOMAINS, STOP, F, singular
from ..engine.normalize import (FIELD_TYPES, NFR_CATEGORIES, clean_list, clean_text, model_summary,
                                normalize_model)
from .base import Agent

TX_VERBS = {"order": ("Order", "orders", "Place Order"), "reserve": ("Reservation", "reservations", "Reserve"),
            "book": ("Booking", "bookings", "Book"), "borrow": ("Loan", "loans", "Borrow"),
            "rent": ("Rental", "rentals", "Rent"), "request": ("Request", "requests", "Request"),
            "apply": ("Application", "applications", "Apply"), "enroll": ("Enrollment", "enrollments", "Enroll"),
            "buy": ("Order", "orders", "Buy"), "purchase": ("Order", "orders", "Buy")}

NFR_HINTS = {
    "Performance": ["fast", "quick", "speed", "performance", "efficient", "latency", "real-time", "realtime"],
    "Security": ["secure", "security", "safe", "login", "auth", "password", "privacy", "role"],
    "Scalability": ["scale", "scalable", "scalability", "many users", "concurrent", "thousands"],
    "Usability": ["easy", "simple", "user-friendly", "responsive", "mobile", "intuitive", "beautiful", "modern"],
    "Reliability": ["reliable", "available", "availability", "consistent", "no double", "accurate"],
}
STANDARD_NFR = {
    "Performance": "Catalogue and search API calls respond in < 200 ms for up to 10k records on commodity hardware.",
    "Security": "Passwords hashed with PBKDF2-SHA256 + per-user salt; bearer-token sessions; parameterised SQL; "
                "server-side input validation; role-based authorisation; all output HTML-escaped (XSS).",
    "Scalability": "Stateless REST API (sessions in DB) so instances can scale horizontally; SQLite can be swapped "
                   "for PostgreSQL without API changes.",
    "Usability": "Responsive single-page UI usable on mobile and desktop; clear feedback for every action.",
    "Reliability": "All writes are transactional; capacity/stock changes are atomic so values never go negative.",
    "Maintainability": "Modular code, docstrings on every endpoint, automated unit + integration tests.",
}

# ------------------------------------------------------------------ LLM output contracts
_FIELD = {"type": "object", "properties": {"name": {"type": "string"}, "type": {"type": "string", "enum": list(FIELD_TYPES)},
                                           "label": {"type": "string"}}, "required": ["name", "type", "label"]}
MODEL_SCHEMA = {
    "type": "object",
    "properties": {
        "app_name": {"type": "string"}, "emoji": {"type": "string"}, "tagline": {"type": "string"},
        "hero_title": {"type": "string"}, "primary_color": {"type": "string"}, "accent_color": {"type": "string"},
        "dark_theme": {"type": "boolean"}, "customer_role": {"type": "string"}, "admin_role": {"type": "string"},
        "entity": {"type": "object", "properties": {
            "name": {"type": "string"}, "plural": {"type": "string"},
            "fields": {"type": "array", "minItems": 3, "maxItems": 7, "items": _FIELD},
            "title_field": {"type": "string"}, "category_field": {"type": "string"},
            "price_field": {"type": "string"}, "capacity_field": {"type": "string"}},
            "required": ["name", "plural", "fields", "title_field", "category_field", "price_field", "capacity_field"]},
        "has_transaction": {"type": "boolean"},
        "transaction": {"type": "object", "properties": {
            "name": {"type": "string"}, "plural": {"type": "string"}, "action_verb": {"type": "string"},
            "quantity_label": {"type": "string"},
            "extra_fields": {"type": "array", "maxItems": 2, "items": {
                "type": "object", "properties": {"name": {"type": "string"},
                                                 "type": {"type": "string", "enum": ["str", "date"]},
                                                 "label": {"type": "string"}},
                "required": ["name", "type", "label"]}}},
            "required": ["name", "plural", "action_verb", "quantity_label", "extra_fields"]},
    },
    "required": ["app_name", "emoji", "tagline", "hero_title", "primary_color", "accent_color", "dark_theme",
                 "customer_role", "admin_role", "entity", "has_transaction", "transaction"],
}
SRS_SCHEMA = {
    "type": "object",
    "properties": {
        "summary": {"type": "string"},
        "objectives": {"type": "array", "minItems": 2, "maxItems": 4, "items": {"type": "string"}},
        "functional_requirements": {"type": "array", "minItems": 4, "maxItems": 10, "items": {
            "type": "object", "properties": {"text": {"type": "string"},
                                             "priority": {"type": "string", "enum": ["Must", "Should", "Could"]}},
            "required": ["text", "priority"]}},
        "non_functional_requirements": {"type": "array", "minItems": 3, "maxItems": 6, "items": {
            "type": "object", "properties": {"category": {"type": "string", "enum": list(NFR_CATEGORIES)},
                                             "text": {"type": "string"}}, "required": ["category", "text"]}},
        "business_rules": {"type": "array", "minItems": 1, "maxItems": 5, "items": {"type": "string"}},
        "assumptions": {"type": "array", "maxItems": 4, "items": {"type": "string"}},
        "out_of_scope": {"type": "array", "maxItems": 4, "items": {"type": "string"}},
    },
    "required": ["summary", "objectives", "functional_requirements", "non_functional_requirements",
                 "business_rules", "assumptions", "out_of_scope"],
}

TASK_MODEL = """Design the data model and branding of the web application in the user's idea.
- entity: the ONE main thing users browse (a show, a dish, a book, a doctor...). Give it 3-7 fields the idea needs.
  Never include id, foreign keys (..._id) or timestamps - they are added automatically.
- field types: str (short text), text (long text), int, float, date (YYYY-MM-DD), datetime (YYYY-MM-DD HH:MM).
- title_field: field shown as the card title. category_field: short text field used for filter chips.
- price_field: the float price field, or "" if nothing is paid for.
  capacity_field: the int field counting how many are left (seats, stock, copies, slots), or "" if unlimited.
- has_transaction: true if users book / order / reserve / borrow / rent / enroll. Then describe that transaction:
  its name, the button text, what the quantity counts and up to 2 extra fields (e.g. a date).
  If false, still fill transaction with short placeholder values.
- app_name: a short CamelCase brand unless the user named the app. Pick one emoji and two dark-enough hex colours."""

TASK_SRS = """Write the Software Requirements Specification for this project.
- functional_requirements: 5-9 testable statements of what users and admins can do (priority Must/Should/Could).
- non_functional_requirements: 3-6 measurable quality requirements.
- business_rules: 2-5 rules the system must enforce, including expectations the user did not state
  (for example a booking system must prevent double-booking).
- assumptions: decisions you made where the idea was ambiguous. out_of_scope: what will not be built."""

SRS_SHAPE = """{"summary": "<two sentences: what THIS app does and for whom>",
 "objectives": ["<a measurable goal of this project>"],
 "functional_requirements": [{"text": "<one thing a user or an admin can do in this app>", "priority": "Must"}],
 "non_functional_requirements": [{"category": "Performance", "text": "<a measurable quality target for this app>"}],
 "business_rules": ["<a rule this app must always enforce>"],
 "assumptions": ["<a decision you made where the idea was unclear>"],
 "out_of_scope": ["<something this project will not build>"]}"""


class RequirementAnalysisAgent(Agent):
    agentId = "requirements"
    title = "Requirement Analysis Agent"
    persona = ("You are a senior business analyst. You turn a plain-language idea into a precise, testable "
               "specification and infer the standard expectations the user did not state.")

    def run(self) -> str:
        prompt: str = self.readMemory("prompt")
        text = prompt.lower()
        words = re.findall(r"[a-z][a-z\-]+", text)
        sing = {singular(w) for w in words} | set(words)
        domain, score = self._match_domain(text, sing)
        if domain:
            self.log(f"knowledge base: retrieved reference design for '{domain['key']}' systems (score {score})")
        name_hint = self._extract_name(prompt)

        # The answer-format example is always on-topic: the retrieved design, or for an unfamiliar idea a
        # rough keyword-based draft of THIS idea that the LLM must improve (never an unrelated example).
        draft = domain or self._generic_spec(text, words)
        reference = (self._reference(domain) if domain else
                     "No similar system in the knowledge base. The answer-format example below is only a rough "
                     "keyword-based draft of this idea: replace generic fields (name, category, quantity...) and "
                     "wording with ones specific to the idea.")
        spec = self.think(
            "data model", TASK_MODEL,
            {"The user's idea": prompt, "Reference retrieved from the AMSEA knowledge base": reference},
            MODEL_SCHEMA, self._shape(draft),
            normalize=lambda d: normalize_model(d, domain, name_hint),
            fallback=lambda: self._offline_spec(text, words, domain, name_hint),
            max_tokens=900, attempts=3, forbid_copy=False)
        ent, tx = spec["entity"], spec["transaction"]
        self.log(f"data model: {ent['name']}({', '.join(f['name'] for f in ent['fields'])})"
                 + (f" + {tx['name']} transaction" if tx else ""))

        core = self.think(
            "requirements", TASK_SRS,
            {"The user's idea": prompt, "Data model designed in the previous step": model_summary(spec),
             "Reference rules for similar systems": "\n".join(f"- {r}" for r in (domain or {}).get("rules", []))},
            SRS_SCHEMA, SRS_SHAPE,
            normalize=lambda d: normalize_srs(d, spec),
            fallback=lambda: self._offline_srs(text, spec), max_tokens=1100, attempts=3)

        spec["rules"] = core["business_rules"]
        spec["frs"] = [r["text"] for r in core["functional"]]
        srs = {
            "project_name": spec["name"],
            "domain": spec["key"],
            "summary": core["summary"],
            "objectives": core["objectives"],
            "scope": {"in": ["Web frontend (SPA)", "REST API", "Relational database", "Authentication & roles",
                             f"{ent['name']} catalogue management"] + ([f"{tx['name']} lifecycle"] if tx else []),
                      "out": core["out_of_scope"]},
            "actors": [{"name": spec["actors"][0], "description": "End user of the system"},
                       {"name": spec["actors"][1], "description": "Privileged user who manages data"}],
            "functional": core["functional"],
            "non_functional": core["non_functional"],
            "business_rules": core["business_rules"],
            "constraints": ["Must run without paid services or API keys (open-source LLM via Ollama)",
                            "Python 3.10+, FastAPI, SQLite; browser-only frontend (no build step)"],
            "assumptions": core["assumptions"],
            "spec": {k: spec[k] for k in ("key", "name", "emoji", "tagline", "hero", "theme", "actors",
                                          "entity", "transaction", "seed", "rules")},
        }
        self.writeMemory("requirements", srs)
        return (f"{len(srs['functional'])} functional + {len(srs['non_functional'])} non-functional "
                f"requirements · {ent['name']} data model")

    # ------------------------------------------------------------------ retrieval (RAG)
    def _match_domain(self, text: str, sing: set[str]):
        best, best_score = None, 0
        for d in DOMAINS:
            score = sum((2 if " " in k and k in text else 0) + (1 if k in sing else 0) for k in d["keywords"])
            if score > best_score:
                best, best_score = d, score
        return best, best_score

    @staticmethod
    def _reference(domain) -> str:
        if not domain:
            return "No similar system in the knowledge base - design it from first principles."
        e, t = domain["entity"], domain.get("transaction")
        lines = [f"A typical {domain['key']} system ({domain['name']}) uses:",
                 f"- entity {e['name']}: " + ", ".join(f"{f['name']} ({f['type']})" for f in e["fields"]
                                                       if f["name"] != "emoji"),
                 f"- title {e['title']}, category {e['category']}, price {e['price'] or 'none'}, "
                 f"capacity {e['capacity'] or 'none'}"]
        if t:
            lines.append(f"- transaction {t['name']} (button '{t['verb']}', quantity = {t['qty_label']}"
                         + (", extra: " + ", ".join(f['name'] for f in t["extra"]) if t["extra"] else "") + ")")
        lines += [f"- rule: {r}" for r in domain["rules"]]
        lines.append("Adapt this to the user's idea: add, rename or remove fields as the idea requires.")
        return "\n".join(lines)

    @staticmethod
    def _shape(domain) -> str:
        """Few-shot example: the retrieved design if there is one, otherwise a neutral example."""
        if not domain:
            return NEUTRAL_MODEL_SHAPE
        e, t = domain["entity"], domain.get("transaction")
        shape = {
            "app_name": domain["name"], "emoji": domain["emoji"], "tagline": domain["tagline"],
            "hero_title": domain["hero"], "primary_color": domain["theme"]["primary"],
            "accent_color": domain["theme"]["accent"], "dark_theme": domain["theme"]["dark"],
            "customer_role": domain["actors"][0], "admin_role": domain["actors"][1],
            "entity": {"name": e["name"], "plural": e["plural"],
                       "fields": [{"name": f["name"], "type": f["type"], "label": f["label"]}
                                  for f in e["fields"] if f["name"] != "emoji"],
                       "title_field": e["title"], "category_field": e["category"],
                       "price_field": e["price"] or "", "capacity_field": e["capacity"] or ""},
            "has_transaction": bool(t),
            "transaction": ({"name": t["name"], "plural": t["plural"], "action_verb": t["verb"],
                             "quantity_label": t["qty_label"],
                             "extra_fields": [{"name": f["name"], "type": f["type"], "label": f["label"]}
                                              for f in t["extra"]]}
                            if t else {"name": "", "plural": "", "action_verb": "", "quantity_label": "",
                                       "extra_fields": []}),
        }
        return json.dumps(shape, ensure_ascii=False)

    @staticmethod
    def _extract_name(prompt: str):
        m = re.search(r"\b(?:called|named|titled|name it|brand(?:ed)? as)\s+[\"']?([A-Z][\w]*(?:\s[A-Z][\w]*)?)", prompt)
        return m.group(1).replace(" ", "") if m else None

    @staticmethod
    def _key_for(text: str, has_tx: bool = True) -> str:
        t = text.lower()
        key = "browse"
        if re.search(r"search|filter", t):
            key = "search"
        elif re.search(r"cancel|view my|view and|my \w+s$|return my|drop", t):
            key = "cancel"
        elif re.search(r"admin|manage|librarian|organizer|author|create, edit|add, edit", t):
            key = "manage"
        elif re.search(r"\bbook|order|reserve|borrow|enrol|rent|buy|tickets|appointment|place|purchase", t):
            key = "transact"
        elif re.search(r"log ?in|sign ?(up|in)|regist|authenticat|account|password", t):
            key = "auth"
        if not has_tx and key in ("transact", "cancel"):
            key = "manage"
        return key

    # ------------------------------------------------------------------ offline fallback
    def _offline_spec(self, text: str, words: list[str], domain, name_hint) -> dict:
        spec = copy.deepcopy(domain) if domain else self._generic_spec(text, words)
        spec["name"] = name_hint or spec["name"]
        ent = spec["entity"]
        if not any(f["name"] == "emoji" for f in ent["fields"]):
            ent["fields"].append(F("emoji", "str", "Icon", False))
        if re.search(r"\b(rating|ratings|review|reviews|stars?)\b", text) and not any(
                f["name"] == "rating" for f in ent["fields"]):
            ent["fields"].insert(len(ent["fields"]) - 1, F("rating", "float", "Rating", False))
            spec["seed"] = [row[:-1] + [round(3.8 + (i % 6) * 0.2, 1)] + row[-1:] for i, row in enumerate(spec["seed"])]
            spec["frs"] = spec["frs"] + [f"Show a rating for each {ent['name'].lower()}"]
        return spec

    def _offline_srs(self, text: str, spec: dict) -> dict:
        tx, ent = spec.get("transaction"), spec["entity"]
        plural = ent["plural"].replace("_", " ")
        frs = spec.get("frs") or ([f"Browse all {plural}", f"Search {plural} and filter them by "
                                   f"{ent['category'].replace('_', ' ')}"]
                                  + ([f"{tx['verb']} a {ent['name'].lower()}", f"View and cancel my {tx['plural']}"]
                                     if tx else [])
                                  + [f"Admin can create, edit and delete {plural}"])
        rules = spec.get("rules") or ([f"A {tx['name'].lower()} cannot exceed the {cap_phrase(ent['capacity'])}.",
                                       f"Cancelling a {tx['name'].lower()} releases the reserved quantity."]
                                      if tx else []) + [f"Only authorised users can change {plural}."]
        items = [("Users can register, log in and log out with email and password", "Must", "offline")]
        items += [(t, "Must", "offline") for t in frs]
        functional = _number_frs(items, rules, bool(tx))
        nfrs = []
        for i, (cat, txt) in enumerate(STANDARD_NFR.items(), 1):
            hit = any(h in text for h in NFR_HINTS.get(cat, []))
            nfrs.append({"id": f"NFR-{i}", "category": cat, "text": txt,
                         "source": "explicit in prompt" if hit else "inferred standard expectation"})
        assumptions = [f"Two roles are needed ({spec['actors'][0]} / {spec['actors'][1]}).",
                       "A demo admin and demo user are provisioned on first start for evaluation."]
        if tx and ent.get("price"):
            assumptions.insert(0, "Payment is simulated: the server computes totals; no real gateway is integrated.")
        actors = spec["actors"]
        summary = (f"{spec['name']} is a web application where {actors[0].lower()}s can browse {plural}"
                   + (f" and {tx['verb'].lower()}" if tx else "") + f", while {actors[1].lower()}s manage them.")
        return {"summary": summary,
                "objectives": [f"Digitise the {spec['key']} workflow end-to-end",
                               "Provide a secure, responsive web interface with role-based access",
                               "Deliver tested, reviewed and documented code ready for deployment"],
                "functional": functional, "non_functional": nfrs, "business_rules": rules,
                "assumptions": assumptions,
                "out_of_scope": ["Real payment gateway integration", "Email/SMS notifications", "Native mobile apps"]}

    def _generic_spec(self, text: str, words: list[str]) -> dict:
        cands = []
        for m in re.finditer(r"\b(?:manage|managing|track|tracking|store|storing|list|listing|catalog(?:ue)?"
                             r"|record|recording|organi[sz]e|for)\s+(?:of\s+)?(?:the\s+|their\s+|all\s+|my\s+|our\s+)?([a-z]+)", text):
            w = m.group(1)
            if w not in STOP and len(w) > 2:
                cands.append(singular(w))
        if not cands:
            freq: dict[str, int] = {}
            for w in words:
                if w not in STOP and len(w) > 3:
                    freq[singular(w)] = freq.get(singular(w), 0) + 1
            cands = sorted(freq, key=lambda k: -freq[k])[:1] or ["item"]
        # best signal: the object of a booking verb ("reserve a parking spot" -> parking_spot)
        m = re.search(r"\b(?:book|reserve|rent|borrow|order|buy|purchase|enrol+|hire)s?\s+(?:a|an|the|their|my|our|"
                      r"some)?\s*([a-z]+)(?:\s+([a-z]+))?", text)
        if m and m.group(1) not in STOP:
            second = m.group(2) if m.group(2) and m.group(2) not in STOP and m.group(2) not in TX_VERBS else None
            cands.insert(0, f"{m.group(1)}_{singular(second)}" if second else singular(m.group(1)))
        noun = cands[0]
        fields = [F("name"), F("category"), F("description", "text", required=False), F("quantity", "int"),
                  F("emoji", "str", "Icon", False)]
        cls = "".join(p.title() for p in noun.split("_"))
        tx = None
        for verb, (tname, tplural, tverb) in TX_VERBS.items():
            if re.search(rf"\b{verb}(?:s|ed|ing)?\b", text):
                tx = {"name": tname, "plural": tplural, "verb": tverb, "qty_label": "Quantity", "extra": []}
                break
        seed = [[f"{cls} {chr(65 + i)}", ["General", "Premium", "Standard"][i % 3], f"Sample {noun} number {i + 1}",
                 10 + i * 5, ["📦", "⭐", "🔷", "🟢", "📌", "🎯"][i]] for i in range(6)]
        return {
            "key": "generic", "name": (cls + "Hub") if len(cls) < 10 else cls, "emoji": "🧩",
            "tagline": f"Manage your {noun}s in one place", "hero": f"All {noun}s",
            "theme": {"primary": "#2563eb", "accent": "#7c3aed", "dark": False}, "actors": ["User", "Admin"],
            "entity": {"name": cls, "plural": noun + "s", "title": "name", "category": "category", "price": None,
                       "capacity": "quantity" if tx else None, "meta": ["description"], "fields": fields},
            "transaction": tx,
            "rules": ([f"A {tx['name'].lower()} cannot exceed the available quantity.",
                       f"Cancelling a {tx['name'].lower()} restores the quantity."] if tx else [])
                     + [f"Only authorised users can create, edit or delete {noun}s."],
            "frs": [f"Browse all {noun}s", f"Search and filter {noun}s by category",
                    f"Create, edit and delete {noun}s"] + ([f"{tx['verb']} a {noun}", f"View and cancel my {tx['plural']}"]
                                                          if tx else []),
            "seed": seed,
        }


# ---------------------------------------------------------------------- SRS validation
def cap_phrase(capacity: str) -> str:
    """'available_seats' -> 'available seats'; 'stock' -> 'available stock' (never 'available available')."""
    words = capacity.replace("_", " ")
    return words if words.startswith("available") else f"available {words}"


def _number_frs(items: list[tuple[str, str, str]], rules: list[str], has_tx: bool) -> list[dict]:
    items = items + [(f"The system shall enforce: {r}", "Must", "business rule") for r in rules]
    return [{"id": f"FR-{i}", "text": t, "priority": p, "source": src,
             "key": "rule" if src == "business rule" else RequirementAnalysisAgent._key_for(t, has_tx)}
            for i, (t, p, src) in enumerate(items, 1)]


def normalize_srs(d: dict, spec: dict) -> dict:
    tx, ent = spec["transaction"], spec["entity"]
    items, seen = [], set()
    for fr in d.get("functional_requirements") or []:
        txt = clean_text(fr.get("text") if isinstance(fr, dict) else fr, 220)
        if len(txt) >= 8 and txt.lower() not in seen:
            pr = fr.get("priority") if isinstance(fr, dict) and fr.get("priority") in ("Must", "Should", "Could") else "Should"
            items.append((txt, pr, "llm"))
            seen.add(txt.lower())
    if len(items) < 3:
        raise ValueError(f"only {len(items)} usable functional requirements; write at least 4 complete sentences")
    items = items[:9]
    # standard expectations every app needs (the generated code always implements them)
    if not any(re.search(r"log ?in|sign ?(up|in)|regist|authenticat|account", t, re.I) for t, _, _ in items):
        items.insert(0, ("Users can register, log in and log out with email and password", "Must", "standard"))
    if not any(re.search(r"admin|manag|role|permission|authori[sz]", t, re.I) for t, _, _ in items):
        items.append((f"Admins can create, edit and delete {ent['plural'].replace('_', ' ')}", "Must", "standard"))
    rules = clean_list(d.get("business_rules"), 220, 5, min_len=8)
    if tx and ent["capacity"] and not any(
            re.search(r"exceed|over-?book|double|availab|stock|capacity|left|full|sold out|remaining|more than", r, re.I)
            for r in rules):
        rules.insert(0, f"A {tx['name'].lower()} can never take more than the {cap_phrase(ent['capacity'])} "
                        f"(no over-booking).")
    if tx and ent["capacity"] and not any(re.search(r"cancel", r, re.I) for r in rules):
        rules.append(f"Cancelling a {tx['name'].lower()} releases its {tx['qty_label'].lower()} back.")
    nfrs, cats = [], set()
    for n in d.get("non_functional_requirements") or []:
        if isinstance(n, dict) and n.get("category") in NFR_CATEGORIES:
            txt = clean_text(n.get("text"), 220)
            if len(txt) >= 8:
                nfrs.append((n["category"], txt, "LLM (derived from the idea)"))
                cats.add(n["category"])
    nfrs += [(c, t, "standard expectation") for c, t in STANDARD_NFR.items() if c not in cats]
    summary = clean_text(d.get("summary"), 400)
    if len(summary) < 20:
        raise ValueError("summary is missing or too short")
    return {
        "summary": summary,
        "objectives": clean_list(d.get("objectives"), 160, 4, 8) or ["Deliver the idea as a working web app"],
        "functional": _number_frs(items, rules, bool(tx)),
        "non_functional": [{"id": f"NFR-{i}", "category": c, "text": t, "source": s}
                           for i, (c, t, s) in enumerate(nfrs, 1)],
        "business_rules": rules,
        "assumptions": clean_list(d.get("assumptions"), 200, 4, 8),
        "out_of_scope": clean_list(d.get("out_of_scope"), 120, 4) or ["Real payment processing"],
    }
