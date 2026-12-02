"""Planning Agent - the LLM decomposes the project into milestones and assignable tasks,
estimates them and traces every functional requirement to the task that delivers it."""
from __future__ import annotations

import re

from ..engine.normalize import clean_text
from .base import Agent

OWNERS = ["requirements", "architecture", "codegen", "testing", "review", "documentation"]
PHASES = ["sequential setup", "parallel build", "validation / close"]
PLAN_SCHEMA = {
    "type": "object",
    "properties": {"milestones": {"type": "array", "minItems": 3, "maxItems": 6, "items": {
        "type": "object",
        "properties": {
            "name": {"type": "string"}, "phase": {"type": "string", "enum": PHASES},
            "tasks": {"type": "array", "minItems": 1, "maxItems": 5, "items": {
                "type": "object",
                "properties": {"title": {"type": "string"}, "owner": {"type": "string", "enum": OWNERS},
                               "estimate_hours": {"type": "number"},
                               "requirements": {"type": "array", "maxItems": 6, "items": {"type": "string"}}},
                "required": ["title", "owner", "estimate_hours", "requirements"]}}},
        "required": ["name", "phase", "tasks"]}}},
    "required": ["milestones"],
}
PLAN_SHAPE = """{"milestones": [
  {"name": "<milestone name>", "phase": "sequential setup", "tasks": [
     {"title": "<a concrete task for this project>", "owner": "requirements", "estimate_hours": 2, "requirements": ["FR-1"]}]},
  {"name": "<milestone name>", "phase": "parallel build", "tasks": [
     {"title": "<a concrete coding task for this project>", "owner": "codegen", "estimate_hours": 5, "requirements": ["FR-2", "FR-3"]},
     {"title": "<a concrete testing task for this project>", "owner": "testing", "estimate_hours": 2, "requirements": ["FR-2"]}]}]}"""
TASK_PLAN = """Plan the implementation of this project for the AMSEA agent team. Task owners:
requirements (analysis), architecture (design), codegen (backend + frontend code), testing (unit + integration
tests), review (code review), documentation (docs).
Create 4-6 milestones in execution order using the phases: sequential setup -> parallel build -> validation / close.
Each task has a concrete title specific to this project, its owner, an estimate in hours (0.5-16) and the IDs of the
functional requirements it delivers. Every FR id must appear in at least one task."""


class PlanningAgent(Agent):
    agentId = "planning"
    title = "Planning Agent"
    persona = "You are an experienced agile project manager who writes concrete, well-estimated plans."

    def run(self) -> str:
        srs = self.readMemory("requirements")
        arch = self.readMemory("architecture")
        fr_ids = [r["id"] for r in srs["functional"]]
        c = arch["contract"]
        tx = c["transaction"]
        plan = self.think(
            "project plan", TASK_PLAN,
            {"Functional requirements": "\n".join(f"- {r['id']} [{r['priority']}]: {r['text']}" for r in srs["functional"]),
             "What will be built": f"{c['app_name']}: {c['entity']['name']} catalogue"
                                   + (f" with {tx['name']} transactions" if tx else "")
                                   + f"; {len(arch['api'])} REST endpoints; {len(arch['database']['tables'])} tables"},
            PLAN_SCHEMA, PLAN_SHAPE, normalize=lambda d: normalize_plan(d, fr_ids),
            fallback=lambda: offline_plan(srs, arch), max_tokens=1200)
        self.writeMemory("taskList", plan)
        untraced = f", {len(plan['untraced'])} FR(s) untraced" if plan["untraced"] else ""
        return (f"{len(plan['milestones'])} milestones, {plan['task_count']} tasks, "
                f"~{plan['total_estimate_h']} engineer-hours{untraced}")


def _fr_id(raw: str, valid: set[str]) -> str | None:
    m = re.search(r"(\d+)", str(raw))
    fid = f"FR-{m.group(1)}" if m else None
    return fid if fid in valid else None


def finish_plan(milestones: list[dict], fr_ids: list[str]) -> dict:
    n = 0
    prev_last = None
    for i, ms in enumerate(milestones, 1):
        ms["id"] = f"M{i}"
        last_owner_task: dict[str, str] = {}
        for t in ms["tasks"]:
            n += 1
            t["id"] = f"T{n:02d}"
            t["status"] = "planned"
            dep = last_owner_task.get(t["owner"]) or prev_last
            t["depends_on"] = [dep] if dep else []
            last_owner_task[t["owner"]] = t["id"]
        prev_last = ms["tasks"][-1]["id"]
    covered = {r for ms in milestones for t in ms["tasks"] for r in t["requirements"]}
    order = {fid: i for i, fid in enumerate(fr_ids)}
    return {"milestones": milestones, "task_count": n,
            "total_estimate_h": round(sum(t["estimate_h"] for ms in milestones for t in ms["tasks"]), 1),
            "requirements_traced": sorted(covered, key=lambda f: order.get(f, 999)),
            "untraced": [f for f in fr_ids if f not in covered],
            "parallel_tracks": [["codegen"], ["testing"]]}


def normalize_plan(d: dict, fr_ids: list[str]) -> dict:
    valid = set(fr_ids)
    milestones = []
    for ms in d.get("milestones") or []:
        if not isinstance(ms, dict):
            continue
        tasks = []
        for t in ms.get("tasks") or []:
            if not isinstance(t, dict) or t.get("owner") not in OWNERS:
                continue
            title = clean_text(t.get("title"), 140)
            if len(title) < 5:
                continue
            try:
                hours = round(max(0.5, min(16.0, float(t.get("estimate_hours") or 1))) * 2) / 2
            except (TypeError, ValueError):
                hours = 1.0
            reqs = []
            for r in t.get("requirements") or []:
                fid = _fr_id(r, valid)
                if fid and fid not in reqs:
                    reqs.append(fid)
            tasks.append({"title": title, "owner": t["owner"], "estimate_h": hours, "requirements": reqs})
        if tasks:
            milestones.append({"name": clean_text(ms.get("name"), 60) or "Milestone",
                               "phase": ms.get("phase") if ms.get("phase") in PHASES else "parallel build",
                               "tasks": tasks})
    total = sum(len(m["tasks"]) for m in milestones)
    owners = {t["owner"] for m in milestones for t in m["tasks"]}
    if len(milestones) < 3 or total < 5:
        raise ValueError(f"plan has {len(milestones)} milestones / {total} tasks; need at least 3 milestones and 5 tasks")
    if not {"codegen", "testing"} <= owners:
        raise ValueError("the plan must include codegen and testing tasks")
    return finish_plan(milestones[:6], fr_ids)


def offline_plan(srs: dict, arch: dict) -> dict:
    c = arch["contract"]
    ent, tx = c["entity"], c["transaction"]
    fr = {k: [r["id"] for r in srs["functional"] if r["key"] == k] for k in {r["key"] for r in srs["functional"]}}

    def task(title, owner, hours, frs=()):
        return {"title": title, "owner": owner, "estimate_h": hours, "requirements": list(frs)}

    m2 = [task("Database layer: schema, connection handling, seed data", "codegen", 3),
          task("Auth module: register/login/logout, hashing, sessions, roles", "codegen", 4,
               fr.get("auth", []) + fr.get("security", [])),
          task(f"{ent['name']} CRUD + search/filter endpoints", "codegen", 4,
               fr.get("browse", []) + fr.get("search", []) + fr.get("manage", []))]
    if tx:
        m2.append(task(f"{tx['name']} module with atomic capacity rule + cancellation", "codegen", 5,
                       fr.get("transact", []) + fr.get("cancel", []) + fr.get("rule", [])))
    milestones = [
        {"name": "Analysis & Design", "phase": "sequential setup",
         "tasks": [task("Freeze SRS and acceptance criteria", "requirements", 2),
                   task("Approve architecture, schema and API contract", "architecture", 2)]},
        {"name": "Backend implementation", "phase": "parallel build", "tasks": m2},
        {"name": "Frontend implementation", "phase": "parallel build",
         "tasks": [task("Responsive SPA: catalogue, search, chips, cards", "codegen", 5, fr.get("browse", [])),
                   task("SPA: auth dialog, transactions, admin console", "codegen", 5, fr.get("manage", []))]},
        {"name": "Verification (tests)", "phase": "parallel build",
         "tasks": [task("Author unit tests from API contract (parallel with coding)", "testing", 3),
                   task("Author integration tests for user journeys", "testing", 2),
                   task("Execute suite, report failures to Code Generation", "testing", 1)]},
        {"name": "Review & Documentation", "phase": "validation / close",
         "tasks": [task("Static analysis: logic, security, standards", "review", 2),
                   task("Generate API docs, deployment guide, project report", "documentation", 2)]},
    ]
    return finish_plan(milestones, [r["id"] for r in srs["functional"]])
