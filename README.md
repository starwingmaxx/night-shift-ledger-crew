# Night Shift Ledger Crew

An agent team that clears boring deadline-tracking work overnight — built with
**Tirion**, run with **Omega**, powered by **Gemini** (Google AI Pro credits, no
additional billing, no trials).

Built for the WeMakeDevs **Night Shift Hackathon** (deadline 2026-12-23 23:59 IST).

## The problem it solves

We run a real bounty/contest operation with dozens of deadlines. The standing
rule is brutal: an item is *not done* until proof exists (a submission ID, a
link, a score), and the real deadline is always **official deadline − 3 days**.
Items that slip past that internal deadline without proof are exactly the kind
of boring, easy-to-miss work that should be checked by machines all night.

## What the crew does

Two Omega agents, both running on a real Gemini model
(`gemini-3.5-flash-lite`, via a native `generateContent` provider):

1. **Ledger Scanner** (`agents/ledger-scanner.agent.json`)
   - `scan_ledger` — parses the real deadline ledger (Markdown tables) and
     computes, per open item, the official date, the internal deadline
     (official − 3 days), and whether that internal deadline has passed.
   - `results_state_summary` — reads the real bounty results state
     (333+ submissions: decided vs pending counts, pending slugs).
   - Emits a findings list grounded only in tool output.

2. **Fixer** (`agents/fixer.agent.json`)
   - `create_ticket` — files one local fix ticket per overdue finding
     (`tickets/<id>.md`). Idempotent: a re-run returns `already_exists`
     instead of duplicating work.
   - `run_quality_check` — runs the project's own `npm run typecheck` gate.
   - `write_report` — writes the morning report (`reports/morning-report-*.md`)
     with the real numbers from the scan.

## The 6-hour unattended run

`night-run.ts` runs crew cycles for a fixed 6-hour window
(`runs/state.json` is the source of truth):

- State is saved at **every** transition, so killing the process at any point
  loses nothing.
- On restart, cycles marked `running` become `interrupted` and are re-run
  under the same cycle number; `complete`/`failed` cycles are skipped.
- Tickets are idempotent, so a re-run cycle never duplicates a ticket.
- `scripts/pull-the-plug.sh` performs the pull-the-plug test: it kills the
  running process, logs the event to `runs/plug-events.log`, restarts the run,
  and the log shows completed cycles being skipped on resume.
- A restart never extends the window: the end time is always
  `startedAt + 6h` from the *first* start.

Run logs live in `runs/` (`night-run.log`, `state.json`, `plug-events.log`).

## Run it

```bash
npm install
npm start            # one crew cycle (scanner -> fixer), prints both outputs
npm run night-run    # the 6-hour unattended run (flags: --hours, --interval-min)
sh scripts/pull-the-plug.sh   # kill + restart mid-run; watch it resume
npm run typecheck
omega validate --spec agents/ledger-scanner.agent.json --json
omega validate --spec agents/fixer.agent.json --json
```

## How it was built

- **Tirion** (CLI 0.5.0.983, Gemini-backed) authored the code in this repo:
  the Gemini provider, the credential helper, the real tools, the agent
  wiring, and the night-run machinery — see the commit history and Tirion
  session records.
- **Omega** (CLI/SDK 1.7.0) runs the agents: specs in `agents/`, runtime in
  `crew.ts`, tools in `tools.ts`.
- **Model**: Gemini API through the project's registered connector. The API
  credential never touches this repo: `credential.ts` fetches a short-lived
  surrogate from the local auth daemon at runtime and sends it in the
  registered `x-goog-api-key` placement; the real key is swapped in by the
  platform on approved requests to `generativelanguage.googleapis.com`.
- **SonarQube Cloud**: the quality gate for this repo is `tsc --noEmit`
  locally (see `run_quality_check`); the SonarQube Cloud project link is part
  of the hackathon submission package.

## Honest status (2026-12-20)

- Crew cycle verified live against the real ledger and results state:
  scanner found the genuinely overdue item, fixer ticketed it, quality check
  exited 0, morning report written.
- Pull-the-plug test passed on run 1 (2026-12-20 10:03 JST: killed
  mid-sleep, restarted, completed cycles skipped, no duplicate ticket).
- Run 1 stopped after cycle 6 (~1h49m) and run 2 stopped after cycle 4
  (~1h16m, 0 failed) — both processes vanished externally with no error
  or signal log, so neither counts as the 6-hour run.
- Run 3 (`runs/state-run3.json`, `runs/night-run-run3.log`) started
  2026-12-21 08:57 JST inside a tmux session (so it survives the
  launching shell), 6-hour window ending 2026-12-21 14:57 JST.
  Completion is verified from the log, never assumed; see
  `runs/RUN-2026-12-20.md`.
