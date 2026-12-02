"""Command-line runner:  python cli.py "Build a movie ticket booking system" """
import asyncio
import sys

from amsea.orchestrator import Run


async def main(prompt: str) -> None:
    run = Run(prompt)
    task = asyncio.create_task(run.execute())
    async for ev in run.stream():
        t = f"[{ev['t']:7.2f}s]"
        if ev["type"] == "agent":
            extra = ev.get("summary") or ev.get("error") or ""
            secs = f" ({ev['seconds']}s)" if "seconds" in ev else ""
            print(f"{t} {ev['agent']:<13} {ev['status']:<8}{secs} {extra}", flush=True)
        elif ev["type"] == "llm_end":
            print(f"{t}   LLM {ev['agent']}: {ev['status']} - {ev['prompt_tokens']} in / {ev['output_tokens']} out "
                  f"tokens, {ev['tps']} tok/s, {ev['seconds']}s" + (f" ({ev['error']})" if ev.get("error") else ""),
                  flush=True)
        elif ev["type"] == "provenance":
            print(f"{t}   {ev['agent']}: step '{ev['step']}' -> {ev['source']}"
                  + (f" ({ev['model']})" if ev.get("model") else ""), flush=True)
        elif ev["type"] == "log" and ev.get("level") in ("warn", "error"):
            print(f"{t}   ! {ev['agent']}: {ev['msg']}", flush=True)
        elif ev["type"] == "start":
            print(f"AMSEA run {ev['id']}  ·  LLM: {ev['llm']}", flush=True)
    m = await task
    s = m.get("llm_stats", {})
    print(f"\nwall {m['wall_seconds']}s · success={m['success']} · LLM calls {s.get('calls')} "
          f"(accepted {s.get('accepted')}, rejected {s.get('rejected')}, errors {s.get('errors')}) · "
          f"{s.get('output_tokens')} tokens generated at {s.get('tokens_per_s')} tok/s")
    print(f"output: {run.workdir / 'app'}")


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    asyncio.run(main(" ".join(sys.argv[1:]) or "Build a movie ticket booking website"))
