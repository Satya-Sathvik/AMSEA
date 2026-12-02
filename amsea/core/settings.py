"""Persistent AMSEA settings: where the LLM runs, which model, and how strict to be.

Stored in amsea_settings.json (project root); editable from the dashboard (⚙ LLM settings).
Environment variables override the file: AMSEA_LLM, AMSEA_REMOTE_URL, OLLAMA_URL, AMSEA_MODEL.
"""
from __future__ import annotations

import json
import os
import re
import threading
from pathlib import Path

PATH = Path(os.environ.get("AMSEA_SETTINGS", Path(__file__).resolve().parents[2] / "amsea_settings.json"))
MODES = ("required", "auto", "off")
DEFAULTS = {
    "mode": "required",                       # required | auto | off
    "remote_url": "",                         # Colab tunnel, e.g. https://xyz.trycloudflare.com
    "remote_model": "auto",
    "local_url": "http://127.0.0.1:11434",    # Ollama on this computer
    "local_model": "auto",
    "num_ctx": 8192,                          # context window requested from Ollama
}
_lock = threading.Lock()


def _read_file() -> dict:
    try:
        data = json.loads(PATH.read_text(encoding="utf-8"))
        return {k: v for k, v in data.items() if k in DEFAULTS}
    except Exception:
        return {}


def clean_url(url: str) -> str:
    url = (url or "").strip().rstrip("/")
    if url and not re.match(r"^https?://", url):
        url = "https://" + url if "trycloudflare.com" in url else "http://" + url
    return url


def load() -> dict:
    s = {**DEFAULTS, **_read_file()}
    env = os.environ
    if env.get("AMSEA_LLM", "").lower() in MODES:
        s["mode"] = env["AMSEA_LLM"].lower()
    if env.get("AMSEA_REMOTE_URL"):
        s["remote_url"] = env["AMSEA_REMOTE_URL"]
    if env.get("OLLAMA_URL"):
        s["local_url"] = env["OLLAMA_URL"]
    if env.get("AMSEA_MODEL"):
        s["remote_model"] = s["local_model"] = env["AMSEA_MODEL"]
    s["remote_url"], s["local_url"] = clean_url(s["remote_url"]), clean_url(s["local_url"])
    return s


def save(update: dict) -> dict:
    """Validate and persist the given keys; returns the effective settings."""
    with _lock:
        cur = {**DEFAULTS, **_read_file()}
        for k, v in update.items():
            if k not in DEFAULTS:
                continue
            if k == "mode":
                if v not in MODES:
                    raise ValueError(f"mode must be one of {MODES}")
            elif k in ("remote_url", "local_url"):
                v = clean_url(str(v))
            elif k == "num_ctx":
                v = max(2048, min(32768, int(v)))
            else:
                v = str(v).strip() or "auto"
            cur[k] = v
        PATH.write_text(json.dumps(cur, indent=2), encoding="utf-8")
    return load()
