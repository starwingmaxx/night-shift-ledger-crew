import { jsonObjectSchema, tool, type JsonObject } from "@future-agi/omega-core";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";

const PROJECT_ROOT = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_LEDGER_PATH = "/home/hatch/workspace/earning-scout/deadline-ledger-2026-12-15.md";
const DEFAULT_RESULTS_PATH = "/home/hatch/workspace/bounty/results-state.json";

function todayJst(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const year = parts.find((part) => part.type === "year")?.value ?? "";
  const month = parts.find((part) => part.type === "month")?.value ?? "";
  const day = parts.find((part) => part.type === "day")?.value ?? "";
  return `${year}-${month}-${day}`;
}

function shiftDate(yyyyMmDd: string, days: number): string {
  const [year, month, day] = yyyyMmDd.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function parseTableCells(line: string): string[] {
  const cells = line.split("|").map((cell) => cell.trim());
  if (cells.length > 0 && cells[0] === "") {
    cells.shift();
  }
  if (cells.length > 0 && cells[cells.length - 1] === "") {
    cells.pop();
  }
  return cells;
}

function isSeparatorRow(cells: readonly string[]): boolean {
  return cells.length > 0 && cells.every((cell) => /^[-:]+$/.test(cell));
}

export const crewTools = [
  tool({
    name: "scan_ledger",
    description: "Scan the markdown deadline ledger for open items, upcoming deadlines, and closed/completed mentions.",
    inputSchema: jsonObjectSchema(
      {
        ledgerPath: {
          type: "string",
          description: "Optional path to the markdown deadline ledger file."
        }
      },
      {
        required: [],
        additionalProperties: false,
        description: "Input options for scanning the deadline ledger."
      }
    ),
    annotations: {
      title: "Scan Ledger",
      readOnly: true,
      destructive: false,
      idempotent: true,
      risk: "low",
      approval: {
        mode: "never",
        reason: "Read-only local markdown ledger scan."
      },
      evidence: {
        required: true,
        kinds: ["argument_keys", "content_preview"],
        maxPreviewChars: 1200
      },
      provenance: {
        kind: "local",
        source: "night-shift-ledger-crew"
      }
    },
    async execute(input): Promise<JsonObject> {
      const ledgerPath =
        typeof input.ledgerPath === "string" && input.ledgerPath.trim().length > 0
          ? input.ledgerPath.trim()
          : (process.env.NIGHT_SHIFT_LEDGER_PATH ?? DEFAULT_LEDGER_PATH);

      let markdown: string;
      try {
        markdown = readFileSync(ledgerPath, "utf8");
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Failed to read ledger file at "${ledgerPath}": ${message}`);
      }

      const today = todayJst();
      const sections: Array<{ heading: string; lines: string[] }> = [];
      let currentSection: { heading: string; lines: string[] } | null = null;

      for (const line of markdown.split(/\r?\n/)) {
        if (line.startsWith("## ")) {
          currentSection = { heading: line.slice(3).trim(), lines: [] };
          sections.push(currentSection);
        } else if (currentSection) {
          currentSection.lines.push(line);
        }
      }

      const openItems: JsonObject[] = [];
      const upcoming: JsonObject[] = [];
      let closedMentions = 0;

      for (const section of sections) {
        if (section.heading.includes("未完了")) {
          for (const line of section.lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("|")) continue;
            const cells = parseTableCells(trimmed);
            if (cells.length === 0 || cells[0] === "案件" || isSeparatorRow(cells)) continue;
            if (cells.length >= 4) {
              const name = cells[0];
              const deadlineText = cells[1];
              const status = cells[2];
              const proofNeeded = cells[3];
              const officialDate = /\d{4}-\d{2}-\d{2}/.exec(deadlineText)?.[0] ?? null;
              const internalDeadline = officialDate ? shiftDate(officialDate, -3) : null;
              const internalOverdue = internalDeadline ? internalDeadline < today : false;
              const id = slugify(name) || "item";
              openItems.push({
                id,
                name,
                deadlineText,
                status,
                proofNeeded,
                officialDate,
                internalDeadline,
                internalOverdue
              });
            }
          }
        } else if (section.heading.includes("次の締切")) {
          for (const line of section.lines) {
            const trimmed = line.trim();
            const match = /^-\s+(\d{4}-\d{2}-\d{2})\s*[:：]\s*(.+)$/.exec(trimmed);
            if (!match) continue;
            const date = match[1];
            const label = match[2].trim();
            const internalDeadline = shiftDate(date, -3);
            const internalOverdue = internalDeadline < today;
            upcoming.push({
              date,
              label,
              internalDeadline,
              internalOverdue
            });
          }
        }

        if (
          (section.heading.includes("クローズ") || section.heading.includes("完了")) &&
          !section.heading.includes("未完了")
        ) {
          for (const line of section.lines) {
            const trimmed = line.trim();
            if (trimmed.startsWith("- ")) {
              closedMentions += 1;
            } else if (trimmed.startsWith("|")) {
              const cells = parseTableCells(trimmed);
              if (cells.length > 0 && cells[0] !== "案件" && !isSeparatorRow(cells)) {
                closedMentions += 1;
              }
            }
          }
        }
      }

      return {
        scannedAt: new Date().toISOString(),
        todayJst: today,
        source: ledgerPath,
        openItems,
        upcoming,
        closedMentions
      };
    }
  }),
  tool({
    name: "results_state_summary",
    description: "Summarize submission statuses and pending items from results-state.json.",
    inputSchema: jsonObjectSchema({}, {
      additionalProperties: false,
      description: "No parameters required."
    }),
    annotations: {
      title: "Results State Summary",
      readOnly: true,
      destructive: false,
      idempotent: true,
      risk: "low",
      approval: {
        mode: "never",
        reason: "Read-only summary of local results-state.json."
      },
      evidence: {
        required: true,
        kinds: ["argument_keys", "content_preview"],
        maxPreviewChars: 1200
      },
      provenance: {
        kind: "local",
        source: "night-shift-ledger-crew"
      }
    },
    async execute(): Promise<JsonObject> {
      const resultsPath = process.env.NIGHT_SHIFT_RESULTS_PATH ?? DEFAULT_RESULTS_PATH;
      let raw: string;
      try {
        raw = readFileSync(resultsPath, "utf8");
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Failed to read results state file at "${resultsPath}": ${message}`);
      }

      const parsed = JSON.parse(raw) as { submissions?: Array<Record<string, unknown>> };
      const submissions = Array.isArray(parsed.submissions) ? parsed.submissions : [];
      const byStatus: Record<string, number> = {};
      const pending: JsonObject[] = [];

      for (const entry of submissions) {
        const status = typeof entry.status === "string" ? entry.status : "unknown";
        byStatus[status] = (byStatus[status] ?? 0) + 1;
        if (status === "pending" && pending.length < 25) {
          pending.push({
            slug: typeof entry.slug === "string" ? entry.slug : "",
            title: typeof entry.title === "string" ? entry.title : "",
            result_due: typeof entry.result_due === "string" ? entry.result_due : null
          });
        }
      }

      return {
        total: submissions.length,
        byStatus,
        pending
      };
    }
  }),
  tool({
    name: "create_ticket",
    description: "Create a local markdown ticket file under tickets/ if it does not already exist.",
    inputSchema: jsonObjectSchema(
      {
        id: { type: "string", description: "Ticket identifier (will be slugified)." },
        title: { type: "string", description: "Ticket title." },
        detail: { type: "string", description: "Detailed markdown body for the ticket." }
      },
      {
        additionalProperties: false,
        description: "Ticket fields."
      }
    ),
    annotations: {
      title: "Create Ticket",
      readOnly: false,
      destructive: false,
      idempotent: true,
      risk: "low",
      approval: {
        mode: "never",
        reason: "Creates a local, non-destructive ticket markdown file inside tickets/."
      },
      evidence: {
        required: true,
        kinds: ["argument_keys", "content_preview"],
        maxPreviewChars: 1200
      },
      provenance: {
        kind: "local",
        source: "night-shift-ledger-crew"
      }
    },
    async execute(input): Promise<JsonObject> {
      const id = slugify(String(input.id ?? "")) || "ticket";
      const title = String(input.title ?? "");
      const detail = String(input.detail ?? "");
      const ticketsDir = path.join(PROJECT_ROOT, "tickets");
      const ticketPath = path.join(ticketsDir, `${id}.md`);

      if (existsSync(ticketPath)) {
        return {
          status: "already_exists",
          id,
          path: ticketPath
        };
      }

      mkdirSync(ticketsDir, { recursive: true });
      const content = `# ${title}\n\n- ticket: ${id}\n- created: ${new Date().toISOString()}\n\n${detail}\n`;
      writeFileSync(ticketPath, content, "utf8");

      return {
        status: "created",
        id,
        path: ticketPath
      };
    }
  }),
  tool({
    name: "write_report",
    description: "Write a local report file under reports/ with a sanitized filename.",
    inputSchema: jsonObjectSchema(
      {
        filename: { type: "string", description: "Target report filename." },
        content: { type: "string", description: "Report content to write." }
      },
      {
        additionalProperties: false,
        description: "Report filename and content."
      }
    ),
    annotations: {
      title: "Write Report",
      readOnly: false,
      destructive: false,
      idempotent: true,
      risk: "low",
      approval: {
        mode: "never",
        reason: "Writes a local report file inside reports/."
      },
      evidence: {
        required: true,
        kinds: ["argument_keys", "content_preview"],
        maxPreviewChars: 1200
      },
      provenance: {
        kind: "local",
        source: "night-shift-ledger-crew"
      }
    },
    async execute(input): Promise<JsonObject> {
      const sanitized = path.basename(String(input.filename ?? "")).replace(/[^A-Za-z0-9._-]/g, "-");
      const filename = sanitized && sanitized !== "." && sanitized !== ".." ? sanitized : "report.md";
      const content = String(input.content ?? "");
      const reportsDir = path.join(PROJECT_ROOT, "reports");
      const reportPath = path.join(reportsDir, filename);

      mkdirSync(reportsDir, { recursive: true });
      writeFileSync(reportPath, content, "utf8");

      return {
        status: "written",
        path: reportPath,
        bytes: Buffer.byteLength(content, "utf8")
      };
    }
  }),
  tool({
    name: "run_quality_check",
    description: "Run npm run typecheck inside the project root and return the exit code and output tail.",
    inputSchema: jsonObjectSchema({}, {
      additionalProperties: false,
      description: "No parameters required."
    }),
    annotations: {
      title: "Run Quality Check",
      readOnly: true,
      destructive: false,
      idempotent: true,
      risk: "low",
      approval: {
        mode: "never",
        reason: "Read-only local TypeScript typecheck."
      },
      evidence: {
        required: true,
        kinds: ["argument_keys", "content_preview"],
        maxPreviewChars: 1200
      },
      provenance: {
        kind: "local",
        source: "night-shift-ledger-crew"
      }
    },
    async execute(): Promise<JsonObject> {
      return new Promise((resolve) => {
        try {
          execFile("npm", ["run", "typecheck"], { cwd: PROJECT_ROOT, timeout: 120000 }, (error, stdout, stderr) => {
            const exitCode = error === null ? 0 : (typeof error.code === "number" ? error.code : 1);
            const combined = `${stdout ?? ""}${stderr ?? ""}` || (error ? error.message : "");
            resolve({
              exitCode,
              outputTail: combined.slice(-2000)
            });
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          resolve({
            exitCode: 1,
            outputTail: message.slice(-2000)
          });
        }
      });
    }
  })
];

export const scaffoldTools = crewTools;
