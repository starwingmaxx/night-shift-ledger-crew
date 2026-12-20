# Demo video script (target: under 3 minutes)

Working title: "Night Shift Ledger Crew — the crew that watches your deadlines while you sleep"

## 0:00–0:20 — The problem (screen: the real deadline ledger)
- Voiceover: "We run dozens of bounty and contest deadlines. Our rule: nothing
  is done until proof exists — and the real deadline is always three days
  before the official one. Miss that, and money quietly evaporates."
- Show the ledger's open-items table and the one overdue row.

## 0:20–0:50 — Built with Tirion (screen: terminal)
- Show Tirion building the project: `tirion` session creating
  `gemini-provider.ts` / `tools.ts` / `crew.ts`.
- Voiceover: "The whole crew was built with Tirion — the Gemini provider, the
  ledger tools, the run machinery — against a real Gemini model."

## 0:50–1:30 — Run with Omega (screen: `npm start`)
- Run one crew cycle live. Show the Scanner's findings (the real overdue
  item, internal deadline 2026-12-14), then the Fixer creating
  `tickets/fix-starlight-arena.md`, the quality check exit code 0, and the
  morning report.
- Voiceover: "Omega runs two agents. The Scanner reads the real ledger. The
  Fixer files the ticket, runs the quality gate, and writes the morning
  report. Every number on screen came from a tool call, not the model's
  imagination."

## 1:30–2:20 — The 6-hour night run + pull the plug (screen: `runs/`)
- Show `npm run night-run` starting, `runs/night-run.log` lines, state.json
  cycles.
- Run `sh scripts/pull-the-plug.sh` on camera. Show `plug-events.log`
  (PLUG PULLED → RESTARTED), then the restart log line "resuming existing
  run … skipping complete=1", and cycle 2 reporting the ticket as
  `already_exists`.
- Voiceover: "Six hours, unattended. We pull the plug mid-run — the process
  dies, restarts, and skips everything already done. No repeated work."

## 2:20–2:50 — Quality gate + morning report (screen: report + typecheck)
- Show `npm run typecheck` passing and the generated morning report with the
  real counts (340 submissions tracked, 316 decided, 24 pending).
- Voiceover: "By morning: a report with real numbers, tickets for everything
  overdue, and a quality gate that passed. The boring work got done — while
  nobody was awake."

## 2:50–3:00 — Close
- Title card: repo URL + "Built with Tirion · Run with Omega · Gemini ·
  Night Shift Hackathon".
