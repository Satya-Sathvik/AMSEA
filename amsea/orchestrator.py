"""Orchestrator: builds the agent graph, runs it through the TaskScheduler and
streams progress events (for the live dashboard)."""
from __future__ import annotations

import asyncio
import functools
import json
import os
import shutil
import time
import uuid
from pathlib import Path

from .agents import (ArchitectureAgent, CodeGenerationAgent, CodeReviewAgent, DocumentationAgent,
                     PlanningAgent, RequirementAnalysisAgent, TestingAgent)
from .core.llm import LLM
from .core.memory import SharedMemory
from .core.scheduler import TaskScheduler

WORKSPACE = Path(os.environ.get("AMSEA_WORKSPACE", Path(__file__).resolve().parent.parent / "workspace"))

# (agent class, depends_on) - the three-phase execution model
PIPELINE = [
    (RequirementAnalysisAgent, []),
    (ArchitectureAgent, ["requirements"]),
    (PlanningAgent, ["architecture"]),
    (CodeGenerationAgent, ["planning"]),          # ┐ parallel build phase
    (TestingAgent, ["planning"]),                 # ┘
    (CodeReviewAgent, ["codegen", "testing"]),
    (DocumentationAgent, ["review"]),
]

AGENT_INFO = [{"id": cls.agentId, "title": cls.title, "depends_on": deps} for cls, deps in PIPELINE]


class Run:
    """One end-to-end generation run. Events are buffered so late subscribers can replay."""

    def __init__(self, prompt: str):
        self.id = time.strftime("%Y%m%d-%H%M%S-") + uuid.uuid4().hex[:6]
        self.prompt = prompt
        self.workdir = WORKSPACE / self.id
        self.events: list[dict] = []
        self.done = False
        self._waiters: list[asyncio.Queue] = []
        self.memory = SharedMemory(self.id, self.workdir)
        self.memory.on_write = lambda key, author: self.emit("memory", key=key, author=author)
        self.t0 = time.time()

    def emit(self, kind: str, **data) -> None:
        ev = {"type": kind, "t": round(time.time() - self.t0, 3), **data}
        if kind != "llm_delta":          # token stream is live-only (not stored for replay)
            self.events.append(ev)
        for q in list(self._waiters):
            q.put_nowait(ev)

    async def stream(self):
        q: asyncio.Queue = asyncio.Queue()
        for ev in list(self.events):
            q.put_nowait(ev)
        self._waiters.append(q)
        try:
            while True:
                ev = await q.get()
                yield ev
                if ev["type"] == "complete":
                    break
        finally:
            self._waiters.remove(q)

    async def execute(self) -> dict:
        loop = asyncio.get_running_loop()
        # agents run in worker threads; marshal their events back onto the loop thread
        raw_emit = self.emit
        self.emit = lambda kind, **d: loop.call_soon_threadsafe(lambda: raw_emit(kind, **d))
        self.workdir.mkdir(parents=True, exist_ok=True)
        llm = await asyncio.to_thread(LLM)           # resolves Colab / local endpoint for this run
        llm.on_event = self.emit
        self.memory.write("prompt", self.prompt, "user")
        raw_emit("start", id=self.id, prompt=self.prompt, llm=llm.describe(), llm_status=llm.status(),
                 agents=AGENT_INFO)
        if llm.mode == "required" and not llm.available:
            raw_emit("log", agent="scheduler", level="error",
                     msg=f"No real LLM reachable ({llm.unavailable_reason()}). Start the Colab notebook or "
                         f"Ollama, or switch the LLM mode in settings.")

        sched = TaskScheduler(self.emit)
        for cls, deps in PIPELINE:
            sched.scheduleTask(cls(self.memory, llm, self.emit), deps)
        metrics = await sched.dispatch()
        await asyncio.sleep(0)  # flush thread-marshalled events
        metrics["llm"] = llm.describe()
        metrics["llm_stats"] = llm.stats()
        self.memory.write("llmTrace", llm.trace, "llm")
        metrics["parallel_speedup"] = round(metrics["sequential_seconds"] / max(metrics["wall_seconds"], 1e-6), 2)
        metrics["success"] = all(s == "done" for s in metrics["status"].values())
        self.memory.write("metrics", metrics, "scheduler")
        self.memory.save()
        (self.workdir / "run.json").write_text(json.dumps(
            {"id": self.id, "prompt": self.prompt, "created": self.t0, "events": self.events,
             "name": (self.memory.read("requirements") or {}).get("project_name", "Project"),
             "success": metrics["success"], "llm": llm.describe(), "llm_used": bool(llm.trace)},
            default=str), encoding="utf-8")
        self.done = True
        self.emit = raw_emit
        raw_emit("complete", id=self.id, metrics=metrics)
        return metrics


@functools.lru_cache(maxsize=512)
def _outcome(memory_file: Path, mtime: float) -> dict:
    """Result figures of a finished run for the project list (cached until the file changes)."""
    m = json.loads(memory_file.read_text(encoding="utf-8"))
    tests, review, metrics = m.get("testResults") or {}, m.get("review") or {}, m.get("metrics") or {}
    return {"wall_seconds": metrics.get("wall_seconds"), "tests_passed": tests.get("passed"),
            "tests_total": tests.get("total"), "built": bool(m.get("codeArtifacts")), "score": review.get("score"), "verdict": review.get("verdict")}


def list_projects() -> list[dict]:
    out = []
    if not WORKSPACE.exists():
        return out
    for d in sorted(WORKSPACE.iterdir(), reverse=True):
        f = d / "run.json"
        if f.exists():
            try:
                r = json.loads(f.read_text(encoding="utf-8"))
                start = next((e for e in r.get("events", []) if e.get("type") == "start"), {})
                llm = r.get("llm") or start.get("llm", "")
                used = r.get("llm_used", bool(llm) and not llm.lower().startswith(("offline", "no llm")))
                agents = {e["agent"]: e["status"] for e in r.get("events", []) if e.get("type") == "agent"}
                mem = d / "memory.json"
                outcome = _outcome(mem, mem.stat().st_mtime) if mem.exists() else {}
                out.append({"id": r["id"], "name": r.get("name"), "prompt": r["prompt"],
                            "created": r["created"], "success": r.get("success"), "llm": llm, "llm_used": used,
                            "agents": agents, **outcome})
            except Exception:
                continue
    return out


def delete_project(pid: str) -> bool:
    d = WORKSPACE / pid
    if d.parent == WORKSPACE and d.exists():
        shutil.rmtree(d, ignore_errors=True)
        return True
    return False
