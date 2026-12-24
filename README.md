# AMSEA: Autonomous LLM-based Multi-Agent Software Engineering Assistant

You type a project idea in plain language. Seven AI agents then run the whole SDLC: requirements, architecture, planning, code, tests, review and documentation. Each agent reasons with a **real open-source LLM**. The output is a **running web app** with its source code, a test suite, a review report, documentation, and a trace of every LLM call.

It needs **no paid LLMs and no API keys**. The model runs free on a Google Colab GPU or on your own computer, through [Ollama](https://ollama.com).

---

## 1. Run it

**Windows:** double-click `run.bat`. The first run creates a virtual environment and installs four packages. After that it opens http://localhost:8000. Press **Get Started** there to open the workspace, or go straight to http://localhost:8000/app.

**Manual:**
```bash
python -m venv .venv
.venv\Scripts\activate            # Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
python server.py                  # http://localhost:8000
```

**Command line (no UI):**
```bash
python cli.py "Build a movie ticket booking website where users book seats"
```

**Run the framework's own tests** (they use a deterministic fake model, so they run in seconds):
```bash
pytest -q tests/
```

---

## 2. Connect the LLM (free)

The workspace shows the connected model at the top right and at the bottom of the sidebar. Click either one to open **Model settings**. Until a model answers, **Start Building** stays disabled and the page explains what to do.

### Option A (recommended): a free GPU on Google Colab
1. Go to https://colab.research.google.com, then **File → Upload notebook**, and choose `colab/AMSEA_Colab_LLM.ipynb`.
2. Click **Runtime → Change runtime type → T4 GPU**, then **Runtime → Run all**. The first time takes 3–5 minutes.
3. Copy the `https://….trycloudflare.com` URL the notebook prints.
4. In AMSEA, open Model settings, paste the URL, click **Test Connection**, then **Save changes**.

This runs **Qwen2.5-Coder 7B** on an NVIDIA T4. That setup has not been timed for this project, so no build time is promised here.

Things to know:
- A Colab session ends after about 90 minutes idle (12 hours maximum), and the URL changes each time.
- Free GPUs aren't always available.
- Anyone who has the URL can use your model while the session runs.

### Option B: this computer
1. Install [Ollama](https://ollama.com/download) and start it.
2. Run `ollama pull qwen2.5-coder:1.5b`. This model suits a laptop without a GPU.
3. AMSEA finds it by itself at `http://127.0.0.1:11434` and uses it whenever Colab isn't connected.

In the recorded runs this model wrote about 12 tokens/s on a laptop CPU, and a full project took 8–10 minutes. To use another model: `ollama pull <model>`, then pick it in Model settings.

### Modes

| Mode | Behaviour |
|---|---|
| **Require a model** (default) | Every agent must get its answer from the LLM. If no model is reachable, the run stops with a clear message. |
| **Use the offline engine as a backup** | Uses the LLM. If a step fails, the rule-based offline engine fills in that step, and the fallback is shown in the trace. |
| **Offline engine only** | No LLM at all. Fast and deterministic, useful for quick checks. |

---

## 3. How the agents use the LLM

Each agent has a role-specific system prompt and builds its user prompt from **shared memory**, as on the System Design slide. Answers come back as **JSON constrained by a schema**, so the model can't produce malformed output. A validator then checks every answer. If an answer is rejected, the reason is sent back to the model and it tries again.

| Agent | What the LLM does |
|---|---|
| Requirement Analysis | Designs the data model and branding, then writes the SRS: functional and non-functional requirements, business rules, assumptions, scope. The knowledge base is passed in as retrieved reference material (RAG). |
| Architecture | Explains the rationale and components, **chooses database indexes** (these are emitted into the generated SQL), and builds a threat model with mitigations. |
| Planning | Writes milestones and tasks with estimates, and traces every requirement to the task that delivers it. |
| Code Generation | Writes the app's sample data, and writes **real Python code**: a `validate_<entity>()` function that enforces the business rules. Before it is accepted, that code is safety-checked and **run in a sandbox** against valid records and edge cases. When tests fail, the LLM gets the failures and repairs its code. |
| Testing | Writes a test plan linked to the requirements and **designs edge-case inputs**. These become pytest tests with a fixed rule: the API must answer 201 or 422, never crash. |
| Code Review | Reviews the real code with line numbers. Its findings are marked 🧠 and are advisory. The verdict is decided by the tests and static analysis, so an invented finding can't block a correct app. |
| Documentation | Writes the README's overview, features, user guide, architecture summary, limitations and future work. Reference material is still generated from the real code, so it always matches. |

The framework layer of the generated app (authentication, database, CRUD, transactions) comes from a verified scaffold. That way, a small model's mistakes can't break the whole application.

### Proving it uses a real LLM

- **Live build:** the centre panel shows the model's answer token by token, with the name of the agent that asked. **Raw** shows the exact text.
- **LLM trace:** every call with its exact system prompt, its user prompt (context from shared memory), the raw model response, token counts, speed, and whether the answer was accepted or rejected. You can search it and filter it by agent.
- **Origin labels:** each section of the results says whether it was written by the model, comes from a template, or was measured by running the code. **Metrics** lists the source of every step.
- **Generated files:** the generated README marks the LLM-written sections with 🧠, and the code highlights the LLM-written function.

---

## 4. Using the workspace

1. **New project:** describe the app, or click an example to fill in its prompt. Press **Start Building** (Ctrl+Enter).
2. **Live build:** the left panel shows the seven agents and how they depend on each other, the centre shows what the model is writing, and the right lists every event and finished document. Scroll up to pause the auto-scroll. You can leave or reload the page: the build runs in the server.
3. **Results:** open the finished project from the completion screen or from **Project history**.

| Group | Page | What it shows |
|---|---|---|
| Overview | Live app | The generated website running inside AMSEA, at desktop, tablet or phone width. You can sign up, book or order, and use the admin panel. |
| | Metrics | Build time, a timeline of all agents, token counts, and the source of every step |
| Development | Code | Every generated file, with search |
| | Requirements, Architecture, Plan | The SRS, database diagram, API, threat model, indexes and plan |
| Quality | Tests | Every test with its result, and the raw pytest output |
| | Code review | Score, verdict, the model's opinion, and findings with a link to the code line |
| Documentation | Docs | README, API reference, deployment guide, reports |
| | LLM trace | Every prompt and response |

If an agent fails, the build stops cleanly, the page says why, and everything finished so far stays readable. There is no cancel button, because the server has no way to stop a running build.

**Download ZIP** gives you the generated project. It runs on its own with `run.bat`.

Each generated app has demo logins:
- `admin@<app>.com` / `admin123`
- `user@<app>.com` / `user123`

---

## 5. How the slides map to the code

| Concept (slides) | Where it lives |
|---|---|
| 7 agents, one per SDLC stage | `amsea/agents/*.py` |
| `Agent`: `agentId`, `executeTask()`, `readMemory()`, `writeMemory()` | `amsea/agents/base.py` |
| **LLM-backed agent core**: role prompt plus shared-memory context | `Agent.think()` in `amsea/agents/base.py` |
| LLM client: Colab or local Ollama, streaming, schema output, trace | `amsea/core/llm.py` |
| SharedMemory: `requirements`, `architecture`, `taskList`, `codeArtifacts`, `testResults` | `amsea/core/memory.py` |
| TaskScheduler: `scheduleTask()`, `dispatch()` | `amsea/core/scheduler.py` |
| Three-phase model; Code Gen ∥ Testing | `PIPELINE` in `amsea/orchestrator.py` |
| "Notify new module" / "Report test failures" | memory signals; Code Gen's LLM repair loop |
| Validators for LLM answers, sandbox for LLM code | `amsea/engine/normalize.py` |
| Free GPU model server | `colab/AMSEA_Colab_LLM.ipynb` |

---

## 6. Measured results

These runs used the real local model, `qwen2.5-coder:1.5b`, on an i7-1255U laptop CPU with 7.7 GB RAM and no GPU, in "Require a model" mode:

| Project idea | Time | LLM calls | Tests | Review |
|---|---|---|---|---|
| Movie ticket booking (known domain) | 10.2 min | 11 (8 accepted) | 30/30 passed | approved, 92/100 |
| Office parking-spot booking (new domain) | 8.3 min | 11 (8 accepted) | 33/33 passed (6 edge-case tests designed by the LLM) | approved, 94/100 |
| Agent task monitor (vague prompt, new domain) | 8.9 min | 12 (8 accepted) | 22/22 passed | approved, 81/100 |

- **Speed:** about 12–13 tokens/s on this CPU. All reasoning steps (data model, SRS, architecture, plan, sample data, test design, review, docs) were produced by the LLM.
- **Business-rules code:** the 1.5B model could not write code that passed the checker. Over three attempts it rejected valid records and crashed on empty values, so that optional step was skipped. This is the main reason to use Colab's **7B model**, which is much stronger at code.
- **Colab speed:** the Colab T4 / `qwen2.5-coder:7b` setup was not timed here (it needs your Colab session), so its speed is unknown.
- **Offline mode:** about 3 seconds per project.
- **Framework tests:** 38 passing.

---

## 7. Project structure

```
major project/
├── run.bat / server.py / cli.py     launchers (web UI / command line)
├── static/
│   ├── index.html                   landing page (also works on a static host)
│   ├── app.html                     the workspace, served at /app
│   └── assets/                      css, js modules, fonts, images; no build step and no CDN
├── PRODUCT.md / DESIGN.md           what the interface is for, and its design system
├── colab/AMSEA_Colab_LLM.ipynb      free GPU LLM server (Google Colab + Ollama + Cloudflare tunnel)
├── amsea/
│   ├── core/       llm.py · settings.py · memory.py · scheduler.py
│   ├── agents/     base (LLM core) + 7 agents
│   ├── engine/     normalize (validators, sandbox) · domains (knowledge base) · code/test generators
│   └── orchestrator.py
├── tools/          export_recorded_runs.py: refreshes the recorded runs on the landing page
├── tests/          framework tests (offline engine, LLM path with a fake model, web server)
└── workspace/<run-id>/   every generated project: memory.json, app/, LLM trace
```
