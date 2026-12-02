"""SharedMemory: the single source of truth every agent reads from and writes to.

Holds requirements, architecture, taskList, codeArtifacts, testResults, review, docs
(see the class diagram). Agents never talk to each other directly - only through
this store and the scheduler - which keeps them loosely coupled.
"""
from __future__ import annotations

import asyncio
import copy
import json
import threading
import time
from pathlib import Path
from typing import Any, Callable


class SharedMemory:
    SECTIONS = (
        "prompt", "requirements", "architecture", "taskList",
        "codeArtifacts", "testArtifacts", "testResults", "review", "docs", "metrics",
        "provenance", "llmTrace",
    )

    def __init__(self, project_id: str, workdir: Path):
        self.project_id = project_id
        self.workdir = workdir
        self._data: dict[str, Any] = {k: None for k in self.SECTIONS}
        self._lock = threading.RLock()
        self._signals: dict[str, asyncio.Event] = {}
        self._history: list[dict] = []
        self.on_write: Callable[[str, str], None] | None = None

    # --- read / write -------------------------------------------------------
    def read(self, key: str, default: Any = None) -> Any:
        with self._lock:
            val = self._data.get(key, default)
            return copy.deepcopy(val) if val is not None else default

    def write(self, key: str, value: Any, author: str = "system") -> None:
        with self._lock:
            self._data[key] = value
            self._history.append({"key": key, "author": author, "t": time.time()})
        if self.on_write:
            self.on_write(key, author)

    def append(self, key: str, item: Any) -> None:
        """Atomically append to a list section (safe when parallel agents write at once)."""
        with self._lock:
            self._data.setdefault(key, None)
            if self._data[key] is None:
                self._data[key] = []
            self._data[key].append(item)

    def snapshot(self) -> dict:
        with self._lock:
            return copy.deepcopy(self._data)

    @property
    def history(self) -> list[dict]:
        return list(self._history)

    # --- signals (used for agent-to-agent notification, e.g. "new module") --
    def signal(self, name: str) -> asyncio.Event:
        if name not in self._signals:
            self._signals[name] = asyncio.Event()
        return self._signals[name]

    # --- persistence --------------------------------------------------------
    def save(self) -> None:
        self.workdir.mkdir(parents=True, exist_ok=True)
        (self.workdir / "memory.json").write_text(
            json.dumps(self.snapshot(), indent=2, default=str), encoding="utf-8"
        )

    @classmethod
    def load(cls, project_id: str, workdir: Path) -> "SharedMemory":
        mem = cls(project_id, workdir)
        data = json.loads((workdir / "memory.json").read_text(encoding="utf-8"))
        mem._data.update(data)
        return mem
