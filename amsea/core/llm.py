"""LLM-backed agent core: free, key-less access to real open-source LLMs through the Ollama API.

Where the model runs (tried in this order):
  1. remote_url - Ollama on a free Google Colab GPU, exposed through a Cloudflare quick tunnel
                  (see colab/AMSEA_Colab_LLM.ipynb). No account and no API key needed.
  2. local_url  - Ollama on this computer (http://127.0.0.1:11434).

Modes (dashboard ⚙ LLM settings, or the AMSEA_LLM environment variable):
  required - every agent must get valid output from a real LLM, otherwise the run fails (default)
  auto     - LLM first; the offline engine is used only if the LLM is unreachable or its output
             fails validation - every fallback is recorded and shown
  off      - offline engine only (deterministic; used by the framework's unit tests)

Every call is recorded - prompt, response, token counts, speed - in the run's LLM trace.
"""
from __future__ import annotations

import json
import re
import threading
import time
import uuid
from dataclasses import asdict, dataclass, field

import httpx

from . import settings as settings_mod

# Picked automatically ("auto") from whatever the endpoint has installed, best first.
PREFERRED_MODELS = [
    "qwen2.5-coder:14b", "qwen2.5-coder:7b", "qwen2.5:7b", "llama3.1:8b",
    "qwen2.5-coder:3b", "qwen2.5:3b", "llama3.2:3b", "qwen2.5-coder:1.5b", "qwen2.5:1.5b",
]
KIND_LABEL = {"colab": "Colab GPU", "remote": "remote server", "local": "this computer"}


class LLMError(Exception):
    """The model could not be reached, or returned unusable output."""


@dataclass
class Endpoint:
    url: str
    kind: str                      # colab | remote | local
    models: list = field(default_factory=list)
    model: str | None = None
    version: str = ""
    latency_ms: int = 0
    error: str | None = None


def endpoint_kind(url: str) -> str:
    host = httpx.URL(url).host
    if host in ("127.0.0.1", "localhost", "::1"):
        return "local"
    return "colab" if host.endswith("trycloudflare.com") else "remote"


def pick_model(models: list[str], wanted: str = "auto") -> str | None:
    if not models:
        return None
    if wanted and wanted != "auto":
        for m in models:
            if m == wanted or m == f"{wanted}:latest":
                return m
        return None
    for m in PREFERRED_MODELS:
        if m in models:
            return m
    chat = [m for m in models if "embed" not in m]
    return chat[0] if chat else None


def probe(url: str, wanted: str = "auto", timeout: float = 6.0) -> Endpoint:
    ep = Endpoint(url=url.rstrip("/"), kind=endpoint_kind(url))
    t0 = time.perf_counter()
    try:
        r = httpx.get(f"{ep.url}/api/tags", timeout=timeout)
        r.raise_for_status()
        ep.latency_ms = int((time.perf_counter() - t0) * 1000)
        ep.models = [m["name"] for m in r.json().get("models", [])]
        try:
            ep.version = httpx.get(f"{ep.url}/api/version", timeout=timeout).json().get("version", "")
        except Exception:
            pass
        ep.model = pick_model(ep.models, wanted)
        if not ep.models:
            ep.error = "reachable, but no models installed (ollama pull qwen2.5-coder:7b)"
        elif not ep.model:
            ep.error = f"model '{wanted}' is not installed there"
    except Exception as exc:
        ep.error = f"unreachable ({type(exc).__name__})"
    return ep


def warmup(url: str, model: str, num_ctx: int) -> dict:
    """Load the model into memory with a tiny request, then report where it runs (GPU/CPU)."""
    t0 = time.perf_counter()
    r = httpx.post(f"{url.rstrip('/')}/api/generate", timeout=300, json={
        "model": model, "prompt": "Reply with the single word OK.", "stream": False, "keep_alive": "30m",
        "options": {"num_predict": 4, "num_ctx": num_ctx}})
    r.raise_for_status()
    out = {"reply": r.json().get("response", "").strip(), "warmup_seconds": round(time.perf_counter() - t0, 1)}
    try:
        for m in httpx.get(f"{url.rstrip('/')}/api/ps", timeout=10).json().get("models", []):
            if m.get("name") == model or m.get("model") == model:
                size, vram = m.get("size") or 0, m.get("size_vram") or 0
                out["gpu_percent"] = round(100 * vram / size) if size else 0
    except Exception:
        pass
    return out


def bound_strings(schema, default: int = 600):
    """Copy of a JSON schema where every free-text string has a maxLength. Ollama compiles the schema
    into a decoding grammar, so a small model physically cannot produce a runaway string."""
    if isinstance(schema, list):
        return [bound_strings(s, default) for s in schema]
    if not isinstance(schema, dict):
        return schema
    out = {k: bound_strings(v, default) for k, v in schema.items()}
    if out.get("type") == "string" and "enum" not in out and "maxLength" not in out:
        out["maxLength"] = default
    return out


def parse_json(text: str):
    t = re.sub(r"^\s*```(?:json)?\s*|\s*```\s*$", "", text.strip())
    try:
        return json.loads(t)
    except json.JSONDecodeError:
        m = re.search(r"[\[{].*[\]}]", t, re.S)
        if not m:
            raise
        return json.loads(m.group(0))


class LLM:
    """One instance per run: resolves the endpoint once and records every call."""

    def __init__(self, cfg: dict | None = None, on_event=None):
        self.cfg = cfg or settings_mod.load()
        self.mode = self.cfg["mode"]
        self.endpoint: Endpoint | None = None
        self.checked: list[Endpoint] = []
        self.trace: list[dict] = []
        self._lock = threading.Lock()
        self.on_event = on_event or (lambda *a, **k: None)
        if self.mode == "off":
            return
        for url, wanted in self._candidates():
            ep = probe(url, wanted)
            self.checked.append(ep)
            if ep.model:
                self.endpoint = ep
                break

    def _candidates(self) -> list[tuple[str, str]]:
        out = []
        if self.cfg.get("remote_url"):
            out.append((self.cfg["remote_url"], self.cfg.get("remote_model", "auto")))
        if self.cfg.get("local_url"):
            out.append((self.cfg["local_url"], self.cfg.get("local_model", "auto")))
        return out

    # ------------------------------------------------------------------ status
    @property
    def available(self) -> bool:
        return self.endpoint is not None

    @property
    def model(self) -> str | None:
        return self.endpoint.model if self.endpoint else None

    @property
    def where(self) -> str:
        return KIND_LABEL[self.endpoint.kind] if self.endpoint else "-"

    def describe(self) -> str:
        if self.mode == "off":
            return "Offline engine (LLM disabled)"
        if not self.available:
            return "No LLM reachable"
        return f"{self.model} · {self.where}"

    def unavailable_reason(self) -> str:
        if self.mode == "off":
            return "LLM mode is 'off'"
        if not self.checked:
            return "no LLM endpoint configured"
        return "; ".join(f"{ep.url}: {ep.error}" for ep in self.checked)

    def status(self) -> dict:
        return {"mode": self.mode, "available": self.available, "describe": self.describe(),
                "model": self.model, "where": self.where, "kind": self.endpoint.kind if self.endpoint else None,
                "url": self.endpoint.url if self.endpoint else None,
                "endpoints": [asdict(ep) for ep in self.checked],
                "reason": None if self.available else self.unavailable_reason()}

    # ------------------------------------------------------------------ calls
    def chat(self, *, system: str, user: str, schema: dict | None = None, max_tokens: int = 1200,
             temperature: float = 0.2, agent: str = "", purpose: str = "") -> dict:
        """Streams one chat completion. With `schema`, Ollama constrains decoding so the reply is
        JSON matching that schema. Returns the trace record (response text + statistics)."""
        if not self.available:
            raise LLMError(self.unavailable_reason())
        cid = uuid.uuid4().hex[:8]
        rec = {"id": cid, "agent": agent, "purpose": purpose, "model": self.model, "where": self.where,
               "system": system, "user": user, "response": "", "status": "running", "error": None,
               "prompt_tokens": 0, "output_tokens": 0, "seconds": 0.0, "tokens_per_s": 0.0,
               "started": time.time()}
        with self._lock:
            self.trace.append(rec)
        body = {"model": self.model, "stream": True, "keep_alive": "30m",
                "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
                "options": {"temperature": temperature, "num_predict": max_tokens,
                            "num_ctx": int(self.cfg.get("num_ctx", 8192))}}
        if schema is not None:
            body["format"] = bound_strings(schema)
        emit = self.on_event
        emit("llm_start", agent=agent, call=cid, purpose=purpose, model=self.model, where=self.where)
        parts: list[str] = []
        pending: list[str] = []
        t0 = last = time.perf_counter()
        try:
            timeout = httpx.Timeout(connect=20, read=300, write=60, pool=20)
            with httpx.stream("POST", f"{self.endpoint.url}/api/chat", json=body, timeout=timeout) as r:
                if r.status_code != 200:
                    raise LLMError(f"HTTP {r.status_code}: {r.read().decode(errors='replace')[:300]}")
                for line in r.iter_lines():
                    if not line.strip():
                        continue
                    msg = json.loads(line)
                    if msg.get("error"):
                        raise LLMError(str(msg["error"]))
                    chunk = (msg.get("message") or {}).get("content") or ""
                    if chunk:
                        parts.append(chunk)
                        pending.append(chunk)
                        now = time.perf_counter()
                        if now - last > 0.15:
                            emit("llm_delta", agent=agent, call=cid, text="".join(pending))
                            pending.clear()
                            last = now
                    if msg.get("done"):
                        rec["prompt_tokens"] = msg.get("prompt_eval_count", 0)
                        rec["output_tokens"] = msg.get("eval_count", 0)
                        gen_s = (msg.get("eval_duration") or 0) / 1e9
                        rec["tokens_per_s"] = round(rec["output_tokens"] / gen_s, 1) if gen_s else 0.0
                        rec["done_reason"] = msg.get("done_reason")
            if pending:
                emit("llm_delta", agent=agent, call=cid, text="".join(pending))
            rec["response"] = "".join(parts)
            rec["status"] = "received"
            if rec.get("done_reason") == "length":
                rec["status"] = "truncated"
                raise LLMError(f"output hit the {max_tokens}-token limit before finishing")
            return rec
        except httpx.HTTPError as exc:
            rec["status"], rec["error"] = "error", f"{type(exc).__name__}: {exc}"
            raise LLMError(rec["error"]) from exc
        except LLMError as exc:
            rec["response"] = rec["response"] or "".join(parts)
            rec["status"] = rec["status"] if rec["status"] == "truncated" else "error"
            rec["error"] = str(exc)
            raise
        finally:
            rec["seconds"] = round(time.perf_counter() - t0, 2)
            emit("llm_end", agent=agent, call=cid, status=rec["status"], error=rec["error"],
                 prompt_tokens=rec["prompt_tokens"], output_tokens=rec["output_tokens"],
                 seconds=rec["seconds"], tps=rec["tokens_per_s"])

    def stats(self) -> dict:
        calls = list(self.trace)
        acc = [c for c in calls if c["status"] == "accepted"]
        out_tok = sum(c["output_tokens"] for c in calls)
        gen_time = sum(c["output_tokens"] / c["tokens_per_s"] for c in calls if c["tokens_per_s"])
        return {"calls": len(calls), "accepted": len(acc),
                "rejected": sum(c["status"].startswith("rejected") for c in calls),
                "errors": sum(c["status"] in ("error", "truncated") for c in calls),
                "prompt_tokens": sum(c["prompt_tokens"] for c in calls), "output_tokens": out_tok,
                "tokens_per_s": round(out_tok / gen_time, 1) if gen_time else 0.0,
                "llm_seconds": round(sum(c["seconds"] for c in calls), 1),
                "model": self.model, "where": self.where, "mode": self.mode}


# ---------------------------------------------------------------------- cached status for the UI
_status_cache: tuple[float, dict] | None = None


def current_status(refresh: bool = False) -> dict:
    """Endpoint status for the dashboard (cached 15 s so the page stays snappy)."""
    global _status_cache
    if refresh or _status_cache is None or time.time() - _status_cache[0] > 15:
        _status_cache = (time.time(), LLM().status())
    return _status_cache[1]
