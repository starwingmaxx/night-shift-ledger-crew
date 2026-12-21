# Tirion / Omega feedback — draft for the official feedback form

Prepared 2026-12-20 so the form can be submitted in minutes once the
WeMakeDevs project page is registered. Every point below comes from this
repo's actual build/run history.

## Tirion — what worked
- CLI install was one command and the version reported cleanly
  (0.5.0.983). Headless / prompt-style use fit an unattended workflow.
- It authored real, working code across the whole project: a native
  Gemini provider, the ledger tools, the two-agent crew wiring, and the
  resumable night-run machinery — not just a scaffold.

## Tirion — what broke / what's missing
- Session evidence for "built with Tirion" is not exportable as a
  shareable link; for a hackathon submission we had to point at commit
  history instead. A shareable session/build receipt would help.
- No built-in SonarQube Cloud status surface in the CLI flow we used:
  checking the quality gate still means leaving Tirion for the
  SonarQube Cloud web UI (and a separate GitHub OAuth signup + import).

## Omega — what worked
- `omega validate` on both agent specs and the scaffold's first-run
  ceremony gave a clear readiness picture (91% at scaffold time).
- The SDK made it practical to save progress per cycle
  (`runs/state.json`): after a deliberate kill mid-run, the restarted
  process skipped completed cycles and re-ran nothing; idempotent
  ticket creation returned `already_exists` instead of duplicating.

## Omega — what broke / what's missing
- Getting a non-echo model wired in took real work: we had to write a
  native Gemini `generateContent` provider ourselves, including
  function-calling thought-signature passthrough. A first-class Gemini
  provider recipe in the cookbook would have saved hours.
- A long unattended run has no built-in supervisor/heartbeat: when our
  first 6-hour run's process was killed externally after cycle 6, there
  was no Omega-side alert or auto-restart. A watchdog option for
  overnight runs is the single biggest missing piece for this use case.

- Update (2026-12-21): runs 1–3 all died the same silent way. The run that
  finally completed the full 6 hours (run 4: 15 cycles, 0 failed) did so
  only after we replaced the long-lived process with a scheduled-launch
  design — an external scheduler started one cycle at a time and the run
  resumed from `runs/state-run4.json`. That workaround is exactly the
  watchdog/supervisor Omega does not provide.

## One line
The pair genuinely works for overnight chores — Tirion builds it,
Omega keeps it going — but the proof trail (SonarQube link, shareable
build evidence, run supervision) still needs manual glue.
