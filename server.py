"""AMSEA web server.

    python server.py            -> http://localhost:8000

Pages
  /                                  public landing page (static; also works without this server)
  /app                               the builder workspace

Endpoints
  POST /api/runs                     start a multi-agent run          {"prompt": "..."}
  GET  /api/runs                     runs started in this server session (lets a reloaded page reconnect)
  GET  /api/runs/{id}/memory/{key}   one shared-memory section of a run, readable while it is still going
  GET  /api/runs/{id}/events         live Server-Sent Events stream of agent activity
  GET  /api/projects                 past runs
  GET  /api/projects/{id}            full shared-memory snapshot (SRS, architecture, plan, tests, review, ...)
  GET  /api/projects/{id}/files      generated file tree
  GET  /api/projects/{id}/file?path= file contents
  GET  /api/projects/{id}/download   ZIP of the generated project
  /preview/{id}/...                  the generated app, running live inside this server
"""
from __future__ import annotations

import asyncio
import importlib.util
import io
import json
import mimetypes
import os
import sqlite3
import sys
import time
import zipfile
from functools import partial
from pathlib import Path
from types import SimpleNamespace

from fastapi import FastAPI, HTTPException
from fastapi.encoders import jsonable_encoder
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from amsea import __version__
from amsea.core import settings as amsea_settings
from amsea.core.llm import current_status, endpoint_kind, probe, warmup
from amsea.orchestrator import AGENT_INFO, WORKSPACE, Run, delete_project, list_projects

ROOT = Path(__file__).resolve().parent
app = FastAPI(title="AMSEA", version=__version__,
              description="Autonomous LLM-based Multi-Agent Software Engineering Assistant")
RUNS: dict[str, Run] = {}
_TASKS: set[asyncio.Task] = set()

EXAMPLES = [
    "Build a movie ticket booking website where users log in, browse shows and book seats without double-booking",
    "Online food delivery app with menu categories, ratings, cart orders and delivery address",
    "Hotel room reservation system with check-in dates and an admin panel",
    "Library management system where members borrow and return books",
    "Doctor appointment booking portal for a hospital",
    "College course registration portal for students with limited seats",
    "A todo / task manager with priorities and due dates",
    "An app to track my plant collection called GreenLeaf",
]


class RunIn(BaseModel):
    prompt: str = Field(..., min_length=5, max_length=2000)


def project_dir(pid: str) -> Path:
    d = (WORKSPACE / pid).resolve()
    if d.parent != WORKSPACE.resolve() or not d.exists():
        raise HTTPException(404, "Project not found")
    return d


# ------------------------------------------------------------------ UI + info
# Windows can map .js to text/plain in the registry, and browsers refuse ES modules served that way.
for _type, _ext in (("text/javascript", ".js"), ("text/css", ".css"), ("image/svg+xml", ".svg"),
                    ("font/woff2", ".woff2"), ("image/webp", ".webp"), ("application/json", ".json")):
    mimetypes.add_type(_type, _ext)


class Assets(StaticFiles):
    """Frontend files. Revalidated on every load, so an updated UI is never served from a stale cache."""

    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        response.headers["Cache-Control"] = "no-cache"
        return response


app.mount("/assets", Assets(directory=ROOT / "static" / "assets"), name="assets")


def page(name: str) -> FileResponse:
    return FileResponse(ROOT / "static" / name, headers={"Cache-Control": "no-cache"})


@app.get("/", include_in_schema=False)
@app.get("/index.html", include_in_schema=False)
def landing():
    return page("index.html")


@app.get("/app", include_in_schema=False)
@app.get("/app.html", include_in_schema=False)
def builder():
    return page("app.html")


@app.get("/favicon.ico", include_in_schema=False)
def favicon():
    return FileResponse(ROOT / "static" / "assets" / "img" / "mark.svg", media_type="image/svg+xml")


@app.get("/api/info")
def info(refresh: bool = False):
    status = current_status(refresh)
    return {"version": __version__, "llm": status["describe"], "llm_status": status, "agents": AGENT_INFO,
            "examples": EXAMPLES, "settings": amsea_settings.load()}


# ------------------------------------------------------------------ LLM settings
class SettingsIn(BaseModel):
    mode: str | None = None
    remote_url: str | None = None
    remote_model: str | None = None
    local_url: str | None = None
    local_model: str | None = None


@app.get("/api/settings")
def get_settings():
    return amsea_settings.load()


@app.post("/api/settings")
def save_settings(body: SettingsIn):
    try:
        saved = amsea_settings.save({k: v for k, v in body.model_dump().items() if v is not None})
    except ValueError as e:
        raise HTTPException(422, str(e))
    return {"settings": saved, "llm_status": current_status(refresh=True)}


class TestIn(BaseModel):
    url: str = Field(..., min_length=4, max_length=300)
    model: str = "auto"
    warm: bool = True


@app.post("/api/llm/test")
def test_llm(body: TestIn):
    """Check an Ollama endpoint (e.g. the Colab tunnel): reachable? which models? GPU? speed?"""
    url = amsea_settings.clean_url(body.url)
    ep = probe(url, body.model, timeout=10)
    out = {"url": url, "kind": endpoint_kind(url), "reachable": not (ep.error or "").startswith("unreachable"),
           "models": ep.models, "model": ep.model, "version": ep.version, "latency_ms": ep.latency_ms,
           "error": ep.error}
    if ep.model and body.warm:
        try:
            out.update(warmup(url, ep.model, amsea_settings.load()["num_ctx"]))
        except Exception as e:
            out["error"] = f"model failed to load: {type(e).__name__}"
    return out


# ------------------------------------------------------------------ runs
@app.post("/api/runs", status_code=201)
async def start_run(body: RunIn):
    run = Run(body.prompt.strip())
    RUNS[run.id] = run
    task = asyncio.create_task(run.execute())
    _TASKS.add(task)
    task.add_done_callback(_TASKS.discard)
    return {"id": run.id}


@app.get("/api/runs")
def session_runs():
    """Runs started since this server came up, newest first: how a reloaded page finds its build again."""
    now = time.time()
    return [{"id": r.id, "prompt": r.prompt, "created": r.t0, "elapsed": round(now - r.t0, 3), "done": r.done}
            for r in reversed(RUNS.values())]


@app.get("/api/runs/{rid}/memory/{key}")
def run_memory(rid: str, key: str):
    """One shared-memory section of a run in this session, as soon as an agent has written it."""
    run = RUNS.get(rid)
    if run is None or key not in run.memory.SECTIONS:
        raise HTTPException(404, "Not found")
    value = run.memory.read(key)
    if value is None:
        raise HTTPException(404, "Not written yet")
    return JSONResponse(jsonable_encoder(value))


@app.get("/api/runs/{rid}/events")
async def run_events(rid: str):
    run = RUNS.get(rid)
    if run is None:  # finished in an earlier server session -> replay
        f = project_dir(rid) / "run.json"
        events = json.loads(f.read_text(encoding="utf-8"))["events"] if f.exists() else []

        async def replay():
            for ev in events:
                yield f"data: {json.dumps(ev, default=str)}\n\n"
        return StreamingResponse(replay(), media_type="text/event-stream")

    async def live():
        async for ev in run.stream():
            yield f"data: {json.dumps(ev, default=str)}\n\n"
    return StreamingResponse(live(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


# ------------------------------------------------------------------ projects
@app.get("/api/projects")
def projects():
    return list_projects()


@app.get("/api/projects/{pid}")
def project(pid: str):
    f = project_dir(pid) / "memory.json"
    if not f.exists():
        raise HTTPException(409, "Run still in progress")
    return JSONResponse(json.loads(f.read_text(encoding="utf-8")))


@app.delete("/api/projects/{pid}")
def remove_project(pid: str):
    project_dir(pid)
    _PREVIEWS.pop(pid, None)
    return {"ok": delete_project(pid)}


SKIP = {"__pycache__", ".pytest_cache"}


def _files(root: Path) -> list[Path]:
    found = [p for p in root.rglob("*") if p.is_file() and not SKIP & set(p.parts)
             and p.suffix not in (".db", ".pyc", ".xml")]
    return sorted(found, key=lambda p: (len(p.relative_to(root).parts) > 1, p.relative_to(root).as_posix()))


@app.get("/api/projects/{pid}/files")
def files(pid: str):
    root = project_dir(pid) / "app"
    return [{"path": p.relative_to(root).as_posix(), "bytes": p.stat().st_size} for p in _files(root)]


@app.get("/api/projects/{pid}/file")
def file(pid: str, path: str):
    root = (project_dir(pid) / "app").resolve()
    p = (root / path).resolve()
    if root not in p.parents or not p.is_file():
        raise HTTPException(404, "File not found")
    return Response(p.read_text(encoding="utf-8"), media_type="text/plain; charset=utf-8")


@app.get("/api/projects/{pid}/download")
def download(pid: str):
    root = project_dir(pid) / "app"
    name = json.loads((project_dir(pid) / "run.json").read_text(encoding="utf-8")).get("name", "project")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for p in _files(root):
            z.write(p, f"{name}/{p.relative_to(root).as_posix()}")
    return Response(buf.getvalue(), media_type="application/zip",
                    headers={"Content-Disposition": f'attachment; filename="{name}.zip"'})


# ------------------------------------------------------------------ live preview
_PREVIEWS: dict[str, tuple[float, object]] = {}


def load_preview(pid: str):
    """Import the generated backend in-process (cached; reloaded if the file changes)."""
    src = project_dir(pid) / "app" / "backend" / "app.py"
    if not src.exists():
        raise HTTPException(404, "No generated app")
    mtime = src.stat().st_mtime
    cached = _PREVIEWS.get(pid)
    if cached and cached[0] == mtime:
        return cached[1]
    mod_name = f"amsea_preview_{pid.replace('-', '_')}"
    spec = importlib.util.spec_from_file_location(mod_name, src)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[mod_name] = mod
    spec.loader.exec_module(mod)
    if "check_same_thread" not in src.read_text(encoding="utf-8"):
        # Apps generated before that option was added fail at random when a page sends several requests at once.
        # The preview repairs them in memory; the saved project is not changed.
        mod.sqlite3 = SimpleNamespace(**{**vars(sqlite3), "connect": partial(sqlite3.connect, check_same_thread=False)})
    _PREVIEWS[pid] = (mtime, mod.app)
    return mod.app


class PreviewDispatcher:
    """ASGI wrapper: /preview/<id>/<path> is served by that project's generated FastAPI app."""

    def __init__(self, main):
        self.main = main

    async def __call__(self, scope, receive, send):
        path = scope.get("path", "")
        if scope["type"] == "http" and path.startswith("/preview/"):
            parts = path.split("/", 3)
            pid = parts[2]
            if len(parts) == 3:  # /preview/<id> -> add trailing slash
                await send({"type": "http.response.start", "status": 307,
                            "headers": [(b"location", f"/preview/{pid}/".encode())]})
                await send({"type": "http.response.body", "body": b""})
                return
            try:
                sub = await asyncio.to_thread(load_preview, pid)
            except HTTPException as e:
                body = json.dumps({"detail": e.detail}).encode()
                await send({"type": "http.response.start", "status": e.status_code,
                            "headers": [(b"content-type", b"application/json")]})
                await send({"type": "http.response.body", "body": body})
                return
            rest = "/" + parts[3]
            child = dict(scope, path=rest, raw_path=rest.encode(), root_path=f"/preview/{pid}")
            await sub(child, receive, send)
            return
        await self.main(scope, receive, send)


asgi = PreviewDispatcher(app)

if __name__ == "__main__":
    import socket
    import threading
    import time
    import webbrowser

    import uvicorn

    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    url = f"http://localhost:{port}"
    print(f"\n  AMSEA running at {url}   (LLM: {current_status()['describe']})"
          f"\n  Keep this window open while you use it. Press Ctrl+C or close it to stop.\n")

    def open_browser_when_ready() -> None:
        """Wait until the server accepts connections, then open the dashboard."""
        for _ in range(100):  # up to ~20 s
            try:
                with socket.create_connection(("127.0.0.1", port), timeout=0.5):
                    break
            except OSError:
                time.sleep(0.2)
        try:
            webbrowser.open(url)
        except Exception:
            pass

    if not os.environ.get("AMSEA_NO_BROWSER"):
        threading.Thread(target=open_browser_when_ready, daemon=True).start()
    uvicorn.run(asgi, host="127.0.0.1", port=port, log_level="warning")
