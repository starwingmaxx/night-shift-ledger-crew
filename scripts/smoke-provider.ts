// Smoke test for GeminiNativeProvider: one plain call + one tool-calling round trip.
// Run: npx tsx scripts/smoke-provider.ts
import { GeminiNativeProvider } from "../gemini-provider.js";
import type { Message } from "@future-agi/omega-core";

const provider = new GeminiNativeProvider();
const agent = { id: "smoke", name: "smoke", instructions: "", model: "gemini" } as never;

const plain = await provider.generate({
  agent,
  messages: [{ role: "user", content: "Reply with exactly: PROVIDER-OK" }],
  tools: [],
  modalities: ["text"],
});
console.log("PLAIN:", JSON.stringify(plain.content), "usage:", JSON.stringify(plain.usage));

const tools = [{
  name: "get_weather",
  description: "Get the current weather for a city.",
  inputSchema: {
    type: "object",
    properties: { city: { type: "string", description: "City name" } },
    required: ["city"],
    additionalProperties: false,
  },
}];

const first = await provider.generate({
  agent,
  messages: [{ role: "user", content: "Use the get_weather tool to check the weather in Tokyo." }],
  tools,
  modalities: ["text"],
});
console.log("TOOLCALL:", JSON.stringify(first.toolCalls));
if (!first.toolCalls?.length) throw new Error("expected a tool call");

const call = first.toolCalls[0];
const second = await provider.generate({
  agent,
  messages: [
    { role: "user", content: "Use the get_weather tool to check the weather in Tokyo." },
    { role: "assistant", content: first.content, toolCalls: first.toolCalls },
    { role: "tool", content: JSON.stringify({ temperatureC: 9, condition: "clear" }), toolCallId: call.id, name: call.name } as Message,
  ],
  tools,
  modalities: ["text"],
});
console.log("FINAL:", JSON.stringify(second.content));
console.log("SMOKE DONE");
