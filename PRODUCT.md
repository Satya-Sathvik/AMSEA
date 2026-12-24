# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

FastAPI serves plain HTML, CSS and JavaScript modules. No build step, no frontend framework, no CDN.

## Users

- **Students and developers** who want a working starting point for a small web application and want to see how it came about. They run AMSEA on their own computer, often a laptop without a GPU, and wait 8 to 10 minutes for a build.
- **Reviewers and examiners** of a final-year engineering project. They need to see that seven agents really work together, that a real model is used, and what it wrote.

## Product Purpose

AMSEA (Autonomous LLM-based Multi-Agent Software Engineering Assistant) turns a short description into a running web application with source code, tests, a review and documentation. Success means the user understands what each agent did, can open the result, and can judge how far to trust it.

## Positioning

A software engineering team inside one workspace. The difference is visible process: every hand-off, prompt, answer, test and failure can be inspected while it happens and afterwards.

## Capabilities and Constraints

- Seven agents in three phases. Setup: Requirement Analysis, Architecture, Planning. Build, in parallel: Code Generation and Testing. Close: Code Review, Documentation. Failed tests go back to Code Generation, for up to three test rounds.
- Open-source models through Ollama only, on this computer or on a Google Colab GPU. No paid model, no API key.
- Generated applications use FastAPI, SQLite, HTML, CSS and JavaScript. One main kind of item and at most one main action per application.
- The model writes decisions, data models, sample data, extra test inputs, optional validation and prose. Tested templates provide the core structure.
- Everything runs locally. There is no hosted version, account, payment or public backend.
- A running build cannot be cancelled. A build interrupted by a server restart cannot be resumed.

## Evidence

- Three recorded runs with `qwen2.5-coder:1.5b` on a laptop without a GPU, 2 December 2026: 10.2, 8.3 and 8.9 minutes; 30/30, 33/33 and 22/22 tests; scores 92, 94 and 81. Source: `static/assets/data/recorded-runs.json`.
- The Colab setup has not been timed.

## Claims to Avoid

- That AI writes every line, or that results are production-ready or free of errors.
- Build times other than the recorded ones, speed-ups, success rates, or superiority over other tools.
- Anything about the team beyond the four names. No invented roles, photos or links, and never the placeholder guide name from the slide deck.

## Terminology

Agent, phase, build, hand-off, results, trace. "Written by the model", "From the template" and "Measured" are the three origin labels. A build is Running, Completed, Partly finished, Failed or Interrupted.

## Brand Commitments

- The mark: seven strokes that form an A, one for each agent, coloured by phase. It doubles as the status display of a build.
- Voice: plain, short, exact. Say what happened and what to do next.

## Accessibility

Keyboard access to everything, visible focus, text contrast of at least 4.5:1, status never shown by colour alone, and full function with reduced motion.
