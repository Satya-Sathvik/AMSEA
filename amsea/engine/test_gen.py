"""Generates a pytest unit + integration suite from the architecture contract.

Written from the API contract alone (not from the code), so the Testing Agent can
author tests concurrently with the Code Generation Agent. Each test is traced to the
requirement(s) it verifies via a `# covers:` marker.
"""
from __future__ import annotations


def sample_value(f: dict, cap_name: str | None):
    t, n = f["type"], f["name"]
    if n == cap_name:
        return 5
    return {"int": 3, "float": 10.0, "date": "2030-01-15", "datetime": "2030-01-15 18:00",
            "text": "Created by the AMSEA testing agent", "bool": True}.get(
        t, "🧪" if n == "emoji" else f"Test {f['label']}")


def render_tests(c: dict, fr_map: dict[str, list[str]]) -> tuple[str, list[dict]]:
    """Returns (source, catalogue) where catalogue lists each test with its kind and FRs."""
    E, T = c["entity"], c.get("transaction")
    tbl = E["table"]
    payload = {f["name"]: sample_value(f, E["capacity"]) for f in E["fields"]}
    required = next(f["name"] for f in E["fields"] if f["required"] and f["type"] in ("str", "text"))
    admin, demo = c["demo"]["admin"], c["demo"]["user"]
    writer = "ADMIN" if c["write_role"] == "admin" else "USER"
    cov = lambda key: ", ".join(fr_map.get(key, [])) or "-"
    cat: list[dict] = []

    def t(name, kind, key, body):
        cat.append({"name": name, "kind": kind, "covers": fr_map.get(key, [])})
        return f"\n\ndef {name}():  # covers: {cov(key)}\n{body}"

    src = [f'''"""Auto-generated test suite for {c["app_name"]} (AMSEA Testing Agent).

Unit tests exercise each endpoint in isolation; integration tests walk complete user journeys.
Run:  pytest -q tests/
"""
import importlib.util
import os
import pathlib
import sys
import tempfile
import uuid

ROOT = pathlib.Path(__file__).resolve().parents[1]
os.environ["APP_DB_PATH"] = os.path.join(tempfile.mkdtemp(prefix="amsea_test_"), "test.db")

_spec = importlib.util.spec_from_file_location("generated_backend", ROOT / "backend" / "app.py")
backend = importlib.util.module_from_spec(_spec)
sys.modules["generated_backend"] = backend
_spec.loader.exec_module(backend)

from fastapi.testclient import TestClient  # noqa: E402

client = TestClient(backend.app)
TABLE = "{tbl}"
PAYLOAD = {payload!r}


def auth(email, password):
    r = client.post("/api/auth/login", json={{"email": email, "password": password}})
    assert r.status_code == 200, r.text
    return {{"Authorization": "Bearer " + r.json()["token"]}}


def new_user():
    email = f"user_{{uuid.uuid4().hex[:8]}}@test.dev"
    r = client.post("/api/auth/register", json={{"email": email, "name": "Tester", "password": "secret123"}})
    assert r.status_code == 201, r.text
    return {{"Authorization": "Bearer " + r.json()["token"]}}


ADMIN = auth("{admin['email']}", "{admin['password']}")
USER = auth("{demo['email']}", "{demo['password']}")


def make_item(**overrides):
    r = client.post(f"/api/{{TABLE}}", json={{**PAYLOAD, **overrides}}, headers={writer})
    assert r.status_code == 201, r.text
    return r.json()''']

    # ------------------------------------------------------------------ unit tests
    src.append(t("test_health_endpoint", "unit", "system", '''    r = client.get("/api/health")
    assert r.status_code == 200 and r.json()["status"] == "ok"'''))
    src.append(t("test_frontend_is_served", "unit", "ui", '''    r = client.get("/")
    assert r.status_code == 200 and "<html" in r.text.lower()'''))
    src.append(t("test_list_returns_seed_data", "unit", "browse", '''    r = client.get(f"/api/{TABLE}")
    assert r.status_code == 200 and len(r.json()) >= 1'''))
    src.append(t("test_search_filters_results", "unit", "search", f'''    item = make_item({E["title"]}="Zyx Unique " + uuid.uuid4().hex[:6])
    r = client.get(f"/api/{{TABLE}}", params={{"q": item["{E["title"]}"]}})
    assert [i["id"] for i in r.json()] == [item["id"]]
    assert client.get(f"/api/{{TABLE}}", params={{"q": "no-such-thing-qq"}}).json() == []'''))
    src.append(t("test_category_filter_and_list", "unit", "search", f'''    item = make_item({E["category"]}="CatX")
    cats = client.get("/api/categories").json()
    assert "CatX" in cats
    rows = client.get(f"/api/{{TABLE}}", params={{"category": "CatX"}}).json()
    assert item["id"] in [i["id"] for i in rows] and all(i["{E["category"]}"] == "CatX" for i in rows)'''))
    src.append(t("test_get_missing_item_returns_404", "unit", "browse", '''    assert client.get(f"/api/{TABLE}/999999").status_code == 404'''))
    src.append(t("test_register_and_me", "unit", "auth", '''    h = new_user()
    r = client.get("/api/auth/me", headers=h)
    assert r.status_code == 200 and r.json()["email"].endswith("@test.dev")'''))
    src.append(t("test_register_duplicate_email_conflict", "unit", "auth", f'''    r = client.post("/api/auth/register", json={{"email": "{demo['email']}", "name": "X", "password": "secret123"}})
    assert r.status_code == 409'''))
    src.append(t("test_register_rejects_invalid_input", "unit", "security", '''    r = client.post("/api/auth/register", json={"email": "not-an-email", "name": "X", "password": "1"})
    assert r.status_code == 422'''))
    src.append(t("test_login_wrong_password_rejected", "unit", "auth", f'''    r = client.post("/api/auth/login", json={{"email": "{demo['email']}", "password": "wrong-password"}})
    assert r.status_code == 401'''))
    src.append(t("test_passwords_are_hashed", "unit", "security", f'''    conn = backend.connect()
    row = conn.execute("SELECT password_hash FROM users WHERE email = ?", ("{demo['email']}",)).fetchone()
    conn.close()
    assert row["password_hash"] != "{demo['password']}" and len(row["password_hash"]) == 64'''))
    src.append(t("test_logout_invalidates_token", "unit", "auth", '''    h = new_user()
    client.post("/api/auth/logout", headers=h)
    assert client.get("/api/auth/me", headers=h).status_code == 401'''))
    src.append(t("test_protected_endpoints_require_login", "unit", "security", '''    assert client.get("/api/auth/me").status_code == 401
    assert client.post(f"/api/{TABLE}", json=PAYLOAD).status_code == 401
    assert client.get("/api/auth/me", headers={"Authorization": "Bearer forged"}).status_code == 401'''))
    if writer == "ADMIN":
        src.append(t("test_customers_cannot_manage_catalogue", "unit", "security", '''    h = new_user()
    assert client.post(f"/api/{TABLE}", json=PAYLOAD, headers=h).status_code == 403
    assert client.delete(f"/api/{TABLE}/1", headers=h).status_code == 403
    assert client.get("/api/stats", headers=h).status_code == 403'''))
    src.append(t("test_create_validation_rejects_bad_payload", "unit", "manage", f'''    bad = dict(PAYLOAD)
    bad.pop("{required}")
    assert client.post(f"/api/{{TABLE}}", json=bad, headers={writer}).status_code == 422'''))
    src.append(t("test_sql_injection_is_harmless", "unit", "security", '''    r = client.get(f"/api/{TABLE}", params={"q": "' OR 1=1 --"})
    assert r.status_code == 200 and r.json() == []'''))

    # ------------------------------------------------------------------ integration
    src.append(t("test_integration_catalogue_crud_lifecycle", "integration", "manage", f'''    item = make_item()
    iid = item["id"]
    assert client.get(f"/api/{{TABLE}}/{{iid}}").json()["{E["title"]}"] == PAYLOAD["{E["title"]}"]
    upd = {{**PAYLOAD, "{E["title"]}": "Renamed"}}
    r = client.put(f"/api/{{TABLE}}/{{iid}}", json=upd, headers={writer})
    assert r.status_code == 200 and r.json()["{E["title"]}"] == "Renamed"
    assert client.delete(f"/api/{{TABLE}}/{{iid}}", headers={writer}).status_code == 200
    assert client.get(f"/api/{{TABLE}}/{{iid}}").status_code == 404
    assert client.put(f"/api/{{TABLE}}/{{iid}}", json=upd, headers={writer}).status_code == 404'''))

    if T:
        tt, fk, capf = T["table"], T["fk"], E["capacity"]
        extra = {f["name"]: sample_value(f, None) for f in T["extra"]}
        price_check = (f'\n    assert b["total_price"] == round(item["{E["price"]}"] * 2, 2)' if E["price"] else "")
        src.append(f"\n\nEXTRA = {extra!r}\n\n\ndef tx(item_id, qty, headers):\n"
                   f"    return client.post(\"/api/{tt}\", json={{\"{fk}\": item_id, \"quantity\": qty, **EXTRA}}, headers=headers)")
        src.append(t("test_transaction_requires_login", "unit", "transact", '''    assert tx(1, 1, {}).status_code == 401'''))
        src.append(t("test_transaction_unknown_item_404", "unit", "transact", '''    assert tx(999999, 1, USER).status_code == 404'''))
        src.append(t("test_transaction_reduces_capacity", "unit", "transact", f'''    item = make_item()
    r = tx(item["id"], 2, USER)
    assert r.status_code == 201, r.text
    b = r.json(){price_check}
    assert client.get(f"/api/{{TABLE}}/{{item['id']}}").json()["{capf}"] == 3'''))
        src.append(t("test_overbooking_is_rejected", "unit", "rule", f'''    item = make_item()
    assert tx(item["id"], 6, USER).status_code == 409
    assert tx(item["id"], 5, USER).status_code == 201
    assert tx(item["id"], 1, USER).status_code == 409
    assert client.get(f"/api/{{TABLE}}/{{item['id']}}").json()["{capf}"] == 0'''))
        src.append(t("test_invalid_quantity_rejected", "unit", "rule", '''    item = make_item()
    assert tx(item["id"], 0, USER).status_code == 422
    assert tx(item["id"], -3, USER).status_code == 422'''))
        src.append(t("test_cancel_restores_capacity", "unit", "cancel", f'''    item = make_item()
    rid = tx(item["id"], 4, USER).json()["id"]
    assert client.delete(f"/api/{tt}/{{rid}}", headers=USER).status_code == 200
    assert client.get(f"/api/{{TABLE}}/{{item['id']}}").json()["{capf}"] == 5
    assert client.delete(f"/api/{tt}/{{rid}}", headers=USER).status_code == 409'''))
        src.append(t("test_users_cannot_cancel_others_records", "unit", "security", f'''    item = make_item()
    rid = tx(item["id"], 1, USER).json()["id"]
    assert client.delete(f"/api/{tt}/{{rid}}", headers=new_user()).status_code == 403
    assert client.delete(f"/api/{tt}/{{rid}}", headers=ADMIN).status_code == 200'''))
        src.append(t("test_item_with_active_records_cannot_be_deleted", "unit", "rule", f'''    item = make_item()
    rid = tx(item["id"], 1, USER).json()["id"]
    assert client.delete(f"/api/{{TABLE}}/{{item['id']}}", headers=ADMIN).status_code == 409
    client.delete(f"/api/{tt}/{{rid}}", headers=USER)
    assert client.delete(f"/api/{{TABLE}}/{{item['id']}}", headers=ADMIN).status_code == 200'''))
        src.append(t("test_integration_customer_journey", "integration", "transact", f'''    item = make_item()
    h = new_user()
    listed = client.get(f"/api/{{TABLE}}").json()
    assert item["id"] in [i["id"] for i in listed]
    rid = tx(item["id"], 1, h).json()["id"]
    mine = client.get("/api/{tt}", headers=h).json()
    assert [m["id"] for m in mine] == [rid] and mine[0]["item_title"] == item["{E["title"]}"]
    client.delete(f"/api/{tt}/{{rid}}", headers=h)
    assert client.get("/api/{tt}", headers=h).json()[0]["status"] == "cancelled"'''))
        src.append(t("test_integration_admin_sees_all_and_stats", "integration", "manage", f'''    item = make_item()
    tx(item["id"], 1, new_user())
    everyone = client.get("/api/{tt}", params={{"all": "true"}}, headers=ADMIN).json()
    assert len({{r["user_email"] for r in everyone}}) >= 1
    s = client.get("/api/stats", headers=ADMIN).json()
    assert s["users"] >= 2 and s["{tt}"] >= 1'''))
    else:
        who = "new_user()" if writer == "USER" else "ADMIN"
        src.append(t("test_integration_user_journey", "integration", "manage", '''    h = ''' + who + '''
    r = client.post(f"/api/{TABLE}", json=PAYLOAD, headers=h)
    assert r.status_code == 201
    iid = r.json()["id"]
    assert iid in [i["id"] for i in client.get(f"/api/{TABLE}").json()]
    assert client.delete(f"/api/{TABLE}/{iid}", headers=h).status_code == 200'''))
        if writer == "ADMIN":
            src.append(t("test_regular_users_cannot_write", "unit", "security", '''    h = new_user()
    assert client.post(f"/api/{TABLE}", json=PAYLOAD, headers=h).status_code == 403'''))
    return "\n".join(src) + "\n", cat


def render_edge_tests(c: dict, cases: list[dict], model: str) -> tuple[str, list[dict]]:
    """Edge-case tests whose inputs were designed by the Testing Agent's LLM.

    The oracle is fixed and objective, so a wrong guess by the model can't produce a false failure:
    the API must answer 201 (accepted) or 422 (rejected) - never crash - and an accepted record
    must read back exactly as sent."""
    writer = "ADMIN" if c["write_role"] == "admin" else "USER"
    src = ["\n\n# " + "-" * 76,
           f"# Edge-case tests designed by the Testing Agent's LLM ({model}).",
           "# Oracle: HTTP 201 or 422 only (never a crash); accepted records must read back unchanged."]
    catalogue = []
    for case in cases:
        covers = case["covers"]
        src.append(f'''

def {case["test"]}():  # covers: {", ".join(covers) or "-"}
    # {case["description"]}
    payload = {{**PAYLOAD, **{case["payload"]!r}}}
    r = client.post(f"/api/{{TABLE}}", json=payload, headers={writer})
    assert r.status_code in (201, 422), f"unexpected HTTP {{r.status_code}}: {{r.text[:300]}}"
    if r.status_code == 201:
        new_id = r.json()["id"]
        stored = client.get(f"/api/{{TABLE}}/{{new_id}}").json()
        for key, value in payload.items():
            assert stored[key] == value, f"{{key}}: sent {{value!r}} but stored {{stored[key]!r}}"
        client.delete(f"/api/{{TABLE}}/{{new_id}}", headers={writer})''')
        catalogue.append({"name": case["test"], "kind": "llm-edge", "covers": covers,
                          "description": case["description"]})
    return "\n".join(src[:3]) + "".join(src[3:]) + "\n", catalogue
