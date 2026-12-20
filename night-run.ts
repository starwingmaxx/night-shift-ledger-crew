import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runCycle } from "./crew.js";

type CycleStatus = "running" | "complete" | "failed" | "interrupted";

interface CycleRecord {
  n: number;
  status: CycleStatus;
  startedAt: string;
  finishedAt?: string;
  attempts: number;
  reportFile?: string;
  error?: string;
}

interface NightRunState {
  startedAt: string;
  hours: number;
  intervalMin: number;
  cycles: CycleRecord[];
}

interface CliOptions {
  hours: number;
  intervalMin: number;
  stateRelOrAbs: string;
  logRelOrAbs: string;
}

function parseArgs(argv: string[]): CliOptions {
  let hours = 6;
  let intervalMin = 25;
  let stateRelOrAbs = "runs/state.json";
  let logRelOrAbs = "runs/night-run.log";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--hours") {
      const next = argv[++i];
      if (next === undefined) throw new Error("--hours requires a numeric value");
      hours = Number(next);
      if (!Number.isFinite(hours) || hours <= 0) {
        throw new Error(`Invalid --hours value: ${next}`);
      }
    } else if (arg === "--interval-min") {
      const next = argv[++i];
      if (next === undefined) throw new Error("--interval-min requires a numeric value");
      intervalMin = Number(next);
      if (!Number.isFinite(intervalMin) || intervalMin < 0) {
        throw new Error(`Invalid --interval-min value: ${next}`);
      }
    } else if (arg === "--state") {
      const next = argv[++i];
      if (!next) throw new Error("--state requires a path");
      stateRelOrAbs = next;
    } else if (arg === "--log") {
      const next = argv[++i];
      if (!next) throw new Error("--log requires a path");
      logRelOrAbs = next;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { hours, intervalMin, stateRelOrAbs, logRelOrAbs };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const rootDir = path.dirname(fileURLToPath(import.meta.url));
let activeLogPath: string | undefined;

function log(msg: string): void {
  const line = "[" + new Date().toISOString() + "] " + msg;
  console.log(line);
  if (activeLogPath) {
    appendFileSync(activeLogPath, line + "\n");
  }
}

async function main(): Promise<void> {
  const rawArgs = process.argv.slice(2);
  const opts = parseArgs(rawArgs);

  const runsDir = path.join(rootDir, "runs");
  const statePath = path.resolve(rootDir, opts.stateRelOrAbs);
  const logPath = path.resolve(rootDir, opts.logRelOrAbs);

  mkdirSync(runsDir, { recursive: true });
  mkdirSync(path.dirname(statePath), { recursive: true });
  mkdirSync(path.dirname(logPath), { recursive: true });

  activeLogPath = logPath;

  writeFileSync(path.join(runsDir, "night-run.pid"), String(process.pid));
  writeFileSync(path.join(runsDir, "night-run.args"), rawArgs.join(" "));

  let state: NightRunState;
  if (existsSync(statePath)) {
    const parsed = JSON.parse(readFileSync(statePath, "utf8")) as NightRunState;
    state = {
      startedAt: parsed.startedAt,
      hours: parsed.hours,
      intervalMin: parsed.intervalMin,
      cycles: Array.isArray(parsed.cycles) ? parsed.cycles : [],
    };
    const completedCount = state.cycles.filter((c) => c.status === "complete").length;
    const failedCount = state.cycles.filter((c) => c.status === "failed").length;
    log(
      `resuming existing run startedAt=${state.startedAt} hours=${state.hours} intervalMin=${state.intervalMin} (skipping complete=${completedCount}, failed=${failedCount})`,
    );
    for (const cycle of state.cycles) {
      if (cycle.status === "running") {
        cycle.status = "interrupted";
        log(`cycle ${cycle.n} was running on previous exit; marked interrupted`);
      }
    }
  } else {
    state = {
      startedAt: new Date().toISOString(),
      hours: opts.hours,
      intervalMin: opts.intervalMin,
      cycles: [],
    };
  }

  function save(): void {
    writeFileSync(statePath, JSON.stringify(state, null, 2));
  }

  save();

  const deadlineMs = Date.parse(state.startedAt) + state.hours * 3600_000;

  const handleSignal = (): void => {
    log("signal received, exiting; state already saved");
    process.exit(0);
  };
  process.on("SIGTERM", handleSignal);
  process.on("SIGINT", handleSignal);

  while (Date.now() < deadlineMs) {
    const interruptedIdx = state.cycles.findIndex((c) => c.status === "interrupted");
    let idx: number;
    let n: number;
    let attempts: number;

    if (interruptedIdx !== -1) {
      const existing = state.cycles[interruptedIdx];
      idx = interruptedIdx;
      n = existing.n;
      attempts = existing.attempts + 1;
      state.cycles[idx] = {
        n,
        status: "running",
        startedAt: new Date().toISOString(),
        attempts,
      };
    } else {
      n = state.cycles.length + 1;
      attempts = 1;
      idx = state.cycles.length;
      state.cycles.push({
        n,
        status: "running",
        startedAt: new Date().toISOString(),
        attempts,
      });
    }

    save();
    log("cycle " + n + " start (attempt " + attempts + ")");

    try {
      const r = await runCycle("cycle-" + n);
      state.cycles[idx] = {
        ...state.cycles[idx],
        status: "complete",
        finishedAt: new Date().toISOString(),
        reportFile: r.reportFile,
      };
      save();
      log("cycle " + n + " complete, report " + r.reportFile);
    } catch (err: unknown) {
      const error =
        err instanceof Error
          ? err.message
          : typeof err === "object" && err !== null && "message" in err
            ? String((err as { message: unknown }).message)
            : String(err);
      state.cycles[idx] = {
        ...state.cycles[idx],
        status: "failed",
        finishedAt: new Date().toISOString(),
        error,
      };
      save();
      log("cycle " + n + " FAILED: " + error);
    }

    const intervalMs = state.intervalMin * 60_000;
    if (Date.now() + intervalMs >= deadlineMs) {
      break;
    }
    log("sleeping " + state.intervalMin + " min");
    await sleep(intervalMs);
  }

  const completeCount = state.cycles.filter((c) => c.status === "complete").length;
  const failedCount = state.cycles.filter((c) => c.status === "failed").length;
  const interruptedCount = state.cycles.filter((c) => c.status === "interrupted").length;
  log(
    "NIGHT RUN WINDOW ENDED: complete=" +
      completeCount +
      " failed=" +
      failedCount +
      " interrupted=" +
      interruptedCount,
  );
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? (err.stack ?? err.message) : String(err);
  log("UNEXPECTED ERROR: " + message);
  process.exit(1);
});
