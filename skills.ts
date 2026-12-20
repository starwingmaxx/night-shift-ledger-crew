import { defineSkill } from "@future-agi/omega-core";

export const scaffoldSkills = [
  defineSkill({
    name: "approval-aware-execution",
    version: "1.0.0",
    description: "Crew policy: work only from ledger evidence, keep every action local and reversible, and cite tool output for every claim in a report.",
    instructions: "Plan each step before acting. Use only the tools this agent declares. Base every claim in a report on tool output you actually received in this run; never invent numbers, dates, or submission states. All actions stay inside the project workspace (tickets/ and reports/); never send, submit, delete, or pay anything externally. When evidence is missing, say so in the report instead of guessing.",
    metadata: { source: "night-shift-ledger-crew", preview: false }
  })
];
