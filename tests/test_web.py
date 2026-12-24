"""Tests for the web server and the files of the user interface."""
import asyncio
import io
import os
import re
import zipfile
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

os.environ["AMSEA_LLM"] = "off"  # deterministic offline engine for tests

import amsea.orchestrator as orch  # noqa: E402
import server  # noqa: E402

STATIC = Path(server.ROOT) / "static"


@pytest.fixture(scope="module")
def site(tmp_path_factory):
    """One finished offline build behind the real server."""
    folder = tmp_path_factory.mktemp("workspace")
    with pytest.MonkeyPatch.context() as mp:
        mp.setattr(orch, "WORKSPACE", folder)
        mp.setattr(server, "WORKSPACE", folder)
        with TestClient(server.asgi) as client:
            rid = client.post("/api/runs", json={"prompt": "Library management system where members borrow books"}).json()["id"]
            events = client.get(f"/api/runs/{rid}/events").text      # ends when the build ends
            yield client, rid, events


# ------------------------------------------------------------- pages and assets
@pytest.mark.parametrize("path,kind", [
    ("/", "text/html"), ("/index.html", "text/html"), ("/app", "text/html"), ("/app.html", "text/html"),
    ("/favicon.ico", "image/svg+xml"), ("/assets/js/builder/main.js", "text/javascript"),
    ("/assets/css/base.css", "text/css"), ("/assets/img/mark.svg", "image/svg+xml"),
    ("/assets/data/recorded-runs.json", "application/json")])
def test_pages_and_assets_have_the_right_type(path, kind):
    r = TestClient(server.asgi).get(path)
    assert r.status_code == 200 and r.headers["content-type"].startswith(kind)
    assert "no-cache" in r.headers.get("cache-control", "no-cache")


def test_every_file_the_interface_refers_to_exists():
    missing, external = [], []
    for f in [*STATIC.glob("*.html"), *STATIC.rglob("*.css"), *STATIC.rglob("*.js")]:
        text = f.read_text(encoding="utf-8")
        if f.suffix == ".html":
            refs = re.findall(r"<(?:link|script|img)\b[^>]*?\b(?:href|src)=\"([^\"#]+)\"", text)
        elif f.suffix == ".css":
            refs = re.findall(r"url\(\"?([^)\"]+)\"?\)", text)
        else:
            refs = re.findall(r"(?:from|import)\s*\(?'(\.[^']+)'", text)
        for ref in refs:
            if ref.startswith(("http:", "https:", "//")):
                external.append((f.name, ref))
            elif not ref.startswith("data:") and not (f.parent / ref.split("?")[0]).resolve().exists():
                missing.append((f.name, ref))
    assert not missing
    assert not external, "the interface must work without an internet connection"


# ------------------------------------------------------------- what the interface asks for
def test_session_runs_lets_a_reloaded_page_find_its_build(site):
    client, rid, events = site
    run = next(r for r in client.get("/api/runs").json() if r["id"] == rid)
    assert run["done"] and run["prompt"].startswith("Library") and run["elapsed"] > 0
    assert '"type": "complete"' in events


def test_run_memory_returns_written_sections_only(site):
    client, rid, _ = site
    assert client.get(f"/api/runs/{rid}/memory/requirements").json()["project_name"]
    assert client.get(f"/api/runs/{rid}/memory/nonsense").status_code == 404
    assert client.get("/api/runs/no-such-run/memory/requirements").status_code == 404


def test_project_list_has_the_figures_of_the_history_page(site):
    client, rid, _ = site
    p = next(p for p in client.get("/api/projects").json() if p["id"] == rid)
    assert p["success"] and p["built"] and p["tests_total"] >= p["tests_passed"] > 0
    assert p["score"] and p["wall_seconds"] and set(p["agents"].values()) == {"done"} and len(p["agents"]) == 7


def test_download_is_a_complete_project(site):
    client, rid, _ = site
    names = zipfile.ZipFile(io.BytesIO(client.get(f"/api/projects/{rid}/download").content)).namelist()
    for f in ("backend/app.py", "index.html", "tests/test_app.py", "README.md"):
        assert any(n.endswith(f) for n in names), f
    assert not any(n.endswith((".db", ".pyc")) for n in names)


@pytest.mark.parametrize("older", [False, True])
def test_generated_app_answers_parallel_requests(site, older):
    """A page asks for several things at once. SQLite connections used to fail at random when that happened."""
    client, rid, _ = site
    if older:                           # a project saved before the fix, which must stay as it is on disk
        code = orch.WORKSPACE / rid / "app" / "backend" / "app.py"
        code.write_text(code.read_text(encoding="utf-8").replace(", check_same_thread=False", ""), encoding="utf-8")
        os.utime(code, (1, 1))
    path = f"/api/{client.get(f'/api/runs/{rid}/memory/architecture').json()['contract']['entity']['table']}"
    assert client.get(f"/preview/{rid}{path}").json()

    async def burst():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(server.asgi, raise_app_exceptions=False), base_url="http://t") as c:
            return [r.status_code for _ in range(15) for r in await asyncio.gather(*(c.get(f"/preview/{rid}{path}") for _ in range(8)))]
    assert set(asyncio.run(burst())) == {200}
