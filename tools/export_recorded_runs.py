"""Export the recorded runs shown on the landing page.

    python tools/export_recorded_runs.py

Reads finished runs from workspace/ and writes static/assets/data/recorded-runs.json. The landing page
replays and charts that file, so every figure on it comes from a real run: nothing is typed in by hand.
To show different runs, change RUNS and take new screenshots for static/assets/img/runs/.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from amsea.orchestrator import WORKSPACE  # noqa: E402

OUT = ROOT / "static" / "assets" / "data" / "recorded-runs.json"
RUNS = {                                     # key (also the screenshot name) -> run id
    "cinebook": "20261202-135345-2d7f8f",
    "officehub": "20261202-141256-d9f879",
    "taskmonitor": "20261202-142941-d879b1",
}
REPLAY = "cinebook"                          # the run replayed in the hero
KEEP = {"agent", "memory", "llm_start", "llm_end", "provenance"}


def load(run_id: str) -> tuple[dict, dict]:
    d = WORKSPACE / run_id
    return (json.loads((d / "run.json").read_text(encoding="utf-8")),
            json.loads((d / "memory.json").read_text(encoding="utf-8")))


def summary(key: str, run: dict, mem: dict) -> dict:
    metrics, tests, review = mem["metrics"], mem["testResults"], mem["review"]
    spans: dict[str, dict] = {}
    for ev in run["events"]:
        if ev["type"] == "agent":
            spans.setdefault(ev["agent"], {})["start" if ev["status"] == "running" else "end"] = ev["t"]
    skipped = [p["step"] for p in mem["provenance"] if p["source"] in ("skipped", "removed")]
    return {
        "key": key, "id": run["id"], "name": run["name"], "prompt": run["prompt"], "created": run["created"],
        "model": metrics["llm_stats"]["model"], "where": metrics["llm_stats"]["where"],
        "seconds": metrics["wall_seconds"], "spans": spans,
        "tests": [{"name": c["name"], "kind": c["kind"], "ok": c["outcome"] == "passed"} for c in tests["cases"]],
        "passed": tests["passed"], "total": tests["total"],
        "score": review["score"], "verdict": review["verdict"], "by_severity": review["by_severity"],
        "findings": [{k: f[k] for k in ("severity", "source", "message", "file", "line")} for f in review["findings"]],
        "calls": {k: metrics["llm_stats"][k] for k in ("calls", "accepted", "rejected", "errors")},
        "loc": mem["codeArtifacts"]["loc"], "skipped_steps": skipped,
    }


def excerpt(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[:limit].rsplit("\n", 1)[0] + "\n…"


def replay(run: dict, mem: dict) -> dict:
    """Events with their recorded timestamps, the model's actual answers and the artifacts they produced."""
    events = [{k: v for k, v in ev.items() if k not in ("prompt_tokens", "tps", "model", "where")}
              for ev in run["events"]
              if ev["type"] in KEEP or (ev["type"] == "log" and
                                        (ev["level"] != "info" or ev["msg"].startswith(("round", "notified", "all tests"))))]
    for ev in events:
        if ev.get("msg"):
            ev["msg"] = ev["msg"][:170]
    req, arch, plan = mem["requirements"], mem["architecture"], mem["taskList"]
    app = WORKSPACE / run["id"] / "app"
    code = (app / "backend" / "app.py").read_text(encoding="utf-8")
    start = code.index("def create_booking") if "def create_booking" in code else code.index("@app.post")
    readme = (app / "README.md").read_text(encoding="utf-8")
    return {
        "events": events,
        "calls": {c["id"]: {"agent": c["agent"], "purpose": c["purpose"], "status": c["status"],
                            "tokens": c["output_tokens"], "text": excerpt(c["response"], 1800)}
                  for c in mem["llmTrace"]},
        "requirements": {"functional": [{"id": r["id"], "text": r["text"]} for r in req["functional"][:5]],
                         "total": len(req["functional"]) + len(req["non_functional"]),
                         "fields": [{"name": f["name"], "type": f["type"]} for f in req["spec"]["entity"]["fields"]]},
        "architecture": {"tables": [{"name": t["name"], "columns": [c[:3] for c in t["columns"]]}
                                    for t in arch["database"]["tables"]],
                         "relations": arch["database"]["relations"],
                         "api": [{"method": e["method"], "path": e["path"], "auth": e["auth"]} for e in arch["api"]]},
        "plan": {"milestones": [{"name": m["name"], "tasks": [{"id": t["id"], "title": t["title"],
                                                               "h": t["estimate_h"]} for t in m["tasks"]]}
                                for m in plan["milestones"]], "hours": plan["total_estimate_h"]},
        "code": {"path": "backend/app.py", "text": code[code.rfind("@app.", 0, start):][:1500].rsplit("\n", 1)[0],
                 "line": code[:code.rfind("@app.", 0, start)].count("\n") + 1},
        "review": {"summary": mem["review"]["llm"]["summary"]},
        "readme": excerpt(readme, 1500), "docs": mem["docs"]["files"],
    }


def main() -> None:
    out: dict = {"runs": []}
    for key, run_id in RUNS.items():
        run, mem = load(run_id)
        out["runs"].append(summary(key, run, mem))
        if key == REPLAY:
            out["replay"] = {"key": key, **replay(run, mem)}
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{OUT.relative_to(ROOT)}: {OUT.stat().st_size / 1024:.0f} KB")


if __name__ == "__main__":
    main()
