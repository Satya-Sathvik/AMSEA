"""Agent base class (class diagram): agentId, executeTask(), readMemory(), writeMemory().

Plus the LLM-backed agent core from the System Design slide: think() wraps a real LLM call with a
role-specific system prompt and context drawn from shared memory, asks for structured (JSON
schema-constrained) output, validates it, and feeds validation errors back to the model.
"""
from __future__ import annotations

import asyncio
import json
import re
from typing import Any, Callable

from ..core.llm import LLM, LLMError, parse_json
from ..core.memory import SharedMemory


def copied_example(shape: str, prompt: str, response: str) -> str | None:
    """Small models sometimes echo the format illustration. Returns the first long illustration
    phrase that appears verbatim in the answer but nowhere in the real task/context."""
    phrases = set(re.findall(r'"([^"\\]{20,})"', shape)) | set(re.findall(r"'([^'\\]{20,})'", shape))
    phrases = {p for p in phrases if p.count(" ") >= 3 and "\n" not in p}   # prose phrases only
    for p in sorted(phrases, key=len, reverse=True):
        if p in response and p not in prompt.replace(shape.strip(), ""):
            return p[:60]
    return None


class Agent:
    agentId: str = "agent"
    title: str = "Agent"
    persona: str = ""

    def __init__(self, memory: SharedMemory, llm: LLM, emit):
        self.memory = memory
        self.llm = llm
        self._emit = emit

    # --- shared-memory access ---------------------------------------------
    def readMemory(self, key: str, default: Any = None) -> Any:
        return self.memory.read(key, default)

    def writeMemory(self, key: str, value: Any) -> None:
        self.memory.write(key, value, author=self.agentId)
        self.log(f"wrote '{key}' to shared memory")

    def log(self, msg: str, level: str = "info") -> None:
        self._emit("log", agent=self.agentId, msg=msg, level=level)

    # --- execution -----------------------------------------------------------
    async def executeTask(self) -> str:
        """Run the agent's work in a worker thread so the event loop stays free and
        other agents keep running concurrently."""
        return await asyncio.to_thread(self.run)

    def run(self) -> str:  # pragma: no cover - overridden
        raise NotImplementedError

    # --- LLM-backed core -----------------------------------------------------
    def system_prompt(self, fmt: str = "json") -> str:
        answer = ("Answer with JSON only, in exactly the requested shape." if fmt == "json"
                  else "Answer with a single Python code block only.")
        return (f"You are the {self.title} of AMSEA, an autonomous team of AI agents that together build a "
                f"small web application: a FastAPI REST API, a SQLite database and a single-page HTML/JavaScript "
                f"frontend. {self.persona} {answer} Be specific to this project, realistic and concise.")

    @staticmethod
    def compose(task: str, context: dict[str, Any], shape: str, fmt: str = "json") -> str:
        parts = [f"## Task\n{task.strip()}"]
        for name, value in context.items():
            if value:
                text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=1)
                parts.append(f"## {name}\n{text.strip()}")
        if fmt == "json":
            parts.append(f"## Answer format\nReturn JSON with exactly this structure (the values are only an "
                         f"illustration - write your own for this project):\n{shape.strip()}")
        else:
            parts.append(f"## Answer format\nReturn only the Python code in one ```python block. Example of the "
                         f"expected form (write your own logic for this project):\n```python\n{shape.strip()}\n```")
        return "\n\n".join(parts)

    def think(self, step: str, task: str, context: dict[str, Any], schema: dict | None, shape: str,
              normalize: Callable[[Any], Any], fallback: Callable[[], Any] | None = None, *,
              required: bool = True, max_tokens: int = 900, temperature: float = 0.2, attempts: int = 2,
              fmt: str = "json", forbid_copy: bool = True):
        """One reasoning step of this agent, performed by the LLM.

        fmt="json"  : schema-constrained JSON answer, parsed before `normalize` sees it.
        fmt="python": free-form code answer; `normalize` receives the raw text.
        required=True : no valid answer -> offline fallback in 'auto' mode, run fails in 'required' mode.
        required=False: an optional enhancement - no valid answer simply skips it (returns None)."""
        llm = self.llm
        user = self.compose(task, context, shape, fmt)
        reason = "" if llm.available else llm.unavailable_reason()
        feedback = ""
        for attempt in range(1, (attempts + 1) if llm.available else 1):
            rec = None
            try:
                # each retry samples a little more freely so the model does not repeat the same answer
                rec = llm.chat(system=self.system_prompt(fmt), user=user + feedback,
                               schema=schema if fmt == "json" else None, max_tokens=max_tokens,
                               temperature=min(0.9, temperature + 0.3 * (attempt - 1)),
                               agent=self.agentId, purpose=step)
                if forbid_copy:
                    copied = copied_example(shape, user, rec["response"])
                    if copied:
                        raise ValueError(f"you copied the format illustration (\"{copied}\") instead of writing "
                                         f"content for THIS project")
                result = normalize(parse_json(rec["response"]) if fmt == "json" else rec["response"])
                rec["status"] = "accepted"
                self.record(step, "llm")
                self.log(f"{step}: accepted answer from {llm.model} "
                         f"({rec['output_tokens']} tokens in {rec['seconds']}s)")
                return result
            except (LLMError, ValueError, KeyError, TypeError, AttributeError, IndexError) as exc:
                reason = f"{type(exc).__name__}: {exc}"[:500]
                if rec is not None and rec["status"] == "received":
                    rec["status"], rec["error"] = "rejected", reason
                self.log(f"{step}: attempt {attempt} rejected - {reason}", "warn")
                feedback = (f"\n\n## Your previous answer was rejected\n{reason}\n"
                            f"Fix this and return the complete corrected JSON.")
        if not required:
            self.record(step, "skipped")
            self.log(f"{step}: skipped (no acceptable LLM answer)", "warn")
            return None
        if llm.mode == "required" or fallback is None:
            raise RuntimeError(f"{step}: no valid answer from a real LLM ({reason}). "
                               f"Start the Colab notebook or local Ollama, or change the LLM mode.")
        self.record(step, "offline")
        self.log(f"{step}: falling back to the offline engine ({reason})", "warn")
        return fallback()

    def record(self, step: str, source: str) -> None:
        """Provenance: which steps were produced by the LLM, the offline engine, or skipped."""
        item = {"agent": self.agentId, "step": step, "source": source,
                "model": self.llm.model if source == "llm" else None}
        self.memory.append("provenance", item)
        self._emit("provenance", **item)
