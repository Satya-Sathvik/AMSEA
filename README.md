# AMSEA: Autonomous LLM-based Multi-Agent Software Engineering Assistant

You type a project idea in plain language. Seven AI agents then run the whole SDLC: requirements, architecture, planning, code, tests, review and documentation. Each agent reasons with a **real open-source LLM**. The output is a **running web app** with its source code, a test suite, a review report, documentation, and a trace of every LLM call.

It needs **no paid LLMs and no API keys**. The model runs free on a Google Colab GPU or on your own computer, through [Ollama](https://ollama.com).

---

## 1. Run it

**Windows:** double-click `run.bat`. The first run creates a virtual environment and installs four packages. After that it opens http://localhost:8000.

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

The badge at the top right of the dashboard shows which model the agents will use. Click it to open **LLM settings**.

### Option A (recommended): a free GPU on Google Colab
1. Go to https://colab.research.google.com, then **File → Upload notebook**, and choose `colab/AMSEA_Colab_LLM.ipynb`.
2. Click **Runtime → Change runtime type → T4 GPU**, then **Runtime → Run all**. The first time takes 3–5 minutes.
3. Copy the `https://….trycloudflare.com` URL the notebook prints.
4. In AMSEA, open LLM settings, paste the URL, click **Test**, then **Save**.

This runs **Qwen2.5-Coder 7B** on an NVIDIA T4. A full project takes roughly 1–2 minutes.

Things to know:
- A Colab session ends after about 90 minutes idle (12 hours maximum), and the URL changes each time.
- Free GPUs aren't always available.
- Anyone who has the URL can use your model while the session runs.

### Option B (built in): this computer
Ollama is installed locally with `qwen2.5-coder:1.5b` as a backup. AMSEA uses it automatically when Colab isn't connected. It runs on the CPU at about 12 tokens/s, so a full project takes roughly 8–10 minutes.

To use another model: `ollama pull <model>`, then pick it in LLM settings.

### Modes

| Mode | Behaviour |
|---|---|
| **Require a real LLM** (default) | Every agent must get its answer from the LLM. If no model is reachable, the run stops with a clear message. |
| **LLM with offline fallback** | Uses the LLM. If a step fails, the rule-based offline engine fills in that step, and the fallback is shown in the trace. |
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

- **Live:** while agents work, the left panel streams the model's output token by token.
- **🧠 LLM trace tab:** every call with its exact system prompt, its user prompt (context from shared memory), the raw model response, token counts, speed, and whether the answer was accepted or rejected.
- **Badges:** each agent card shows **🧠 LLM**, or **⚙ offline** if it used the offline engine.
- **Generated files:** the generated README marks the LLM-written sections with 🧠, and the code highlights the LLM-written function.

---

## 4. Using the dashboard

1. Type a prompt, or click an example chip, then click **Build project**.
2. Watch the agents light up and the LLM think.
3. When the run finishes, use these tabs:

| Tab | What it shows |
|---|---|
| Live app | The generated website running inside AMSEA. You can sign up, book or order, and use the admin panel. |
| Code | Every generated file. The LLM-written function is highlighted. |
| Requirements / Architecture / Plan | The SRS, design, threat model, indexes and plan |
| Tests | Test plan, unit, integration and LLM-designed edge-case tests, with results |
| Review | Score, verdict, the LLM reviewer's summary, and findings by source |
| Docs | README, API reference, deployment guide, reports |
| 🧠 LLM trace | Every prompt and response |
| Metrics | Timing, agent timeline (parallel bars), LLM token statistics |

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

These runs used the real local model, `qwen2.5-coder:1.5b`, on an i7-1255U laptop CPU with 7.7 GB RAM and no GPU, in "Require a real LLM" mode:

| Project idea | Time | LLM calls | Tests | Review |
|---|---|---|---|---|
| Movie ticket booking (known domain) | 10.2 min | 11 (8 accepted) | 30/30 passed | approved, 92/100 |
| Office parking-spot booking (new domain) | 8.3 min | 11 (8 accepted) | 33/33 passed (6 edge-case tests designed by the LLM) | approved, 94/100 |

- **Speed:** about 12–13 tokens/s on this CPU. All reasoning steps (data model, SRS, architecture, plan, sample data, test design, review, docs) were produced by the LLM.
- **Business-rules code:** the 1.5B model could not write code that passed the checker. Over three attempts it rejected valid records and crashed on empty values, so that optional step was skipped. This is the main reason to use Colab's **7B model**, which is much stronger at code.
- **Colab speed:** the Colab T4 / `qwen2.5-coder:7b` setup was not timed here (it needs your Colab session). On that GPU, expect roughly 1–2 minutes per project.
- **Offline mode:** about 3 seconds per project.
- **Framework tests:** 20 passing.

---

## 7. Project structure

```
major project/
├── run.bat / server.py / cli.py     launchers (web UI / command line)
├── static/index.html                AMSEA dashboard
├── colab/AMSEA_Colab_LLM.ipynb      free GPU LLM server (Google Colab + Ollama + Cloudflare tunnel)
├── amsea/
│   ├── core/       llm.py · settings.py · memory.py · scheduler.py
│   ├── agents/     base (LLM core) + 7 agents
│   ├── engine/     normalize (validators, sandbox) · domains (knowledge base) · code/test generators
│   └── orchestrator.py
├── tests/          framework tests (offline engine + LLM path with a fake model)
└── workspace/<run-id>/   every generated project: memory.json, app/, LLM trace
```
