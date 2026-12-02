"""TaskScheduler: asynchronous, dependency-aware dispatcher.

scheduleTask() registers an agent with the agents it depends on; dispatch() runs
every agent as soon as all of its dependencies are complete, so independent agents
(Code Generation and Testing) execute concurrently instead of in a rigid pipeline.

Three-phase model from the system design:
  1. sequential setup   : Requirements -> Architecture -> Planning
  2. parallel build     : Code Generation || Testing
  3. validation / close : Review -> Documentation
"""
from __future__ import annotations

import asyncio
import time
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from ..agents.base import Agent


@dataclass
class ScheduledTask:
    agent: "Agent"
    depends_on: list[str] = field(default_factory=list)
    status: str = "pending"          # pending | running | done | failed
    started: float = 0.0
    finished: float = 0.0
    error: str | None = None


class TaskScheduler:
    def __init__(self, emit):
        self.tasks: dict[str, ScheduledTask] = {}
        self.emit = emit

    def scheduleTask(self, agent: "Agent", depends_on: list[str] | None = None) -> None:
        self.tasks[agent.agentId] = ScheduledTask(agent, depends_on or [])

    async def _run(self, task: ScheduledTask, done: dict[str, asyncio.Event]) -> None:
        for dep in task.depends_on:
            await done[dep].wait()
            if self.tasks[dep].status == "failed":
                task.status, task.error = "failed", f"dependency '{dep}' failed"
                self.emit("agent", agent=task.agent.agentId, status="skipped", error=task.error)
                done[task.agent.agentId].set()
                return
        task.status, task.started = "running", time.perf_counter()
        self.emit("agent", agent=task.agent.agentId, status="running")
        try:
            summary = await task.agent.executeTask()
            task.status = "done"
            task.finished = time.perf_counter()
            self.emit("agent", agent=task.agent.agentId, status="done",
                      seconds=round(task.finished - task.started, 3), summary=summary)
        except Exception as exc:  # report, never crash the whole run
            task.status, task.error = "failed", f"{type(exc).__name__}: {exc}"
            task.finished = time.perf_counter()
            self.emit("agent", agent=task.agent.agentId, status="failed", error=task.error)
        finally:
            done[task.agent.agentId].set()

    async def dispatch(self) -> dict:
        done = {aid: asyncio.Event() for aid in self.tasks}
        t0 = time.perf_counter()
        await asyncio.gather(*(self._run(t, done) for t in self.tasks.values()))
        wall = time.perf_counter() - t0
        per_agent = {
            aid: round(t.finished - t.started, 3) if t.finished else 0.0
            for aid, t in self.tasks.items()
        }
        return {
            "wall_seconds": round(wall, 3),
            "sequential_seconds": round(sum(per_agent.values()), 3),
            "per_agent": per_agent,
            "status": {aid: t.status for aid, t in self.tasks.items()},
            "errors": {aid: t.error for aid, t in self.tasks.items() if t.error},
        }
