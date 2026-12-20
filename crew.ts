import { OmegaRuntime, ProviderRegistry, SkillRegistry, ToolRegistry, type AgentSpec, type ContentPart } from "@future-agi/omega-core";
import { GeminiNativeProvider } from "./gemini-provider.js";
import { crewTools } from "./tools.js";
import { scaffoldSkills } from "./skills.js";
import scannerJson from "./agents/ledger-scanner.agent.json" with { type: "json" };
import fixerJson from "./agents/fixer.agent.json" with { type: "json" };
import { pathToFileURL } from "node:url";

function contentToString(content: string | ContentPart[]): string {
  if (typeof content === "string") {
    return content;
  }
  return content
    .map((part) => (part.type === "text" ? part.text : JSON.stringify(part)))
    .join("\n");
}

function buildRuntime(): OmegaRuntime {
  const providers = new ProviderRegistry().register(new GeminiNativeProvider());
  const tools = new ToolRegistry();
  for (const entry of crewTools) {
    tools.register(entry);
  }
  const skills = new SkillRegistry();
  for (const entry of scaffoldSkills) {
    skills.register(entry);
  }
  return new OmegaRuntime({ providers, tools, skills });
}

export async function runCycle(cycleLabel: string): Promise<{ scannerOutput: string; fixerOutput: string; reportFile: string }> {
  const runtime = buildRuntime();
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const reportFile = "morning-report-" + stamp + ".md";

  const scannerRun = await runtime.run(scannerJson as AgentSpec, {
    input: "Run the nightly ledger scan now, following your instructions exactly. Return the complete findings list.",
    sessionId: cycleLabel + "-scanner",
    userId: "night-shift",
    workspaceId: "night-shift-ledger-crew"
  });

  const scannerOutput = contentToString(scannerRun.content);

  const fixerRun = await runtime.run(fixerJson as AgentSpec, {
    input: "Scanner findings:\n\n" + scannerOutput + "\n\nThe report filename for this cycle is: " + reportFile,
    sessionId: cycleLabel + "-fixer",
    userId: "night-shift",
    workspaceId: "night-shift-ledger-crew"
  });

  return {
    scannerOutput,
    fixerOutput: contentToString(fixerRun.content),
    reportFile
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const r = await runCycle("manual");
  console.log("=== SCANNER ===");
  console.log(r.scannerOutput);
  console.log("=== FIXER ===");
  console.log(r.fixerOutput);
  console.log("Report file:", r.reportFile);
}
