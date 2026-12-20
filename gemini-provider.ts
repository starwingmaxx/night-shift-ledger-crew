import type {
  ContentPart,
  JsonObject,
  Message,
  ModelProvider,
  ModelRequest,
  ModelResponse,
  ToolCall,
} from "@future-agi/omega-core";
import { getGeminiSurrogate } from "./credential.js";

type GeminiTextPart = {
  readonly text: string;
};

type GeminiFunctionCallPart = {
  readonly functionCall: {
    readonly name: string;
    readonly args: JsonObject;
  };
  readonly thoughtSignature?: string;
};

type GeminiFunctionResponsePart = {
  readonly functionResponse: {
    readonly name: string;
    readonly response: Record<string, unknown>;
  };
};

type GeminiPart = GeminiTextPart | GeminiFunctionCallPart | GeminiFunctionResponsePart;

interface GeminiContent {
  readonly role: "user" | "model";
  readonly parts: GeminiPart[];
}

interface GeminiFunctionCallingConfig {
  readonly mode: "AUTO" | "NONE" | "ANY";
  readonly allowedFunctionNames?: readonly string[];
}

interface GeminiToolConfig {
  readonly functionCallingConfig: GeminiFunctionCallingConfig;
}

interface GeminiGenerateContentRequest {
  systemInstruction?: { readonly parts: readonly GeminiTextPart[] };
  readonly contents: GeminiContent[];
  tools?: Array<{
    readonly functionDeclarations: Array<{
      readonly name: string;
      readonly description: string;
      readonly parameters: unknown;
    }>;
  }>;
  toolConfig?: GeminiToolConfig;
  generationConfig?: {
    temperature?: number;
    maxOutputTokens?: number;
  };
}

interface GeminiResponsePart {
  readonly text?: unknown;
  readonly functionCall?: {
    readonly name?: unknown;
    readonly args?: unknown;
  };
  readonly thoughtSignature?: unknown;
}

interface GeminiGenerateContentResponse {
  readonly candidates?: Array<{
    readonly content?: {
      readonly parts?: GeminiResponsePart[];
    };
  }>;
  readonly usageMetadata?: {
    readonly promptTokenCount?: unknown;
    readonly candidatesTokenCount?: unknown;
    readonly thoughtsTokenCount?: unknown;
    readonly totalTokenCount?: unknown;
  };
}

function contentToTextParts(content: string | ContentPart[]): GeminiTextPart[] {
  if (typeof content === "string") {
    return [{ text: content }];
  }

  const parts: GeminiTextPart[] = [];
  for (const part of content) {
    if (part.type === "text") {
      parts.push({ text: part.text });
    } else if (part.type === "event") {
      parts.push({ text: JSON.stringify({ event: part.name, payload: part.payload }) });
    }
  }
  return parts;
}

function messageContentToPlainText(content: string | ContentPart[]): string {
  if (typeof content === "string") {
    return content;
  }
  return contentToTextParts(content)
    .map((p) => p.text)
    .join("\n");
}

function parseToolResponseObject(text: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Non-JSON or non-object tool output falls back to { result: text }
  }
  return { result: text };
}

function extractThoughtSignature(metadata: ToolCall["providerMetadata"]): string | undefined {
  if (metadata === null || typeof metadata !== "object" || Array.isArray(metadata)) {
    return undefined;
  }
  const sig = (metadata as Record<string, unknown>).thoughtSignature;
  return typeof sig === "string" && sig.length > 0 ? sig : undefined;
}

function sanitizeSchema(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sanitizeSchema);
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  const input = value as Record<string, unknown>;
  const output: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(input)) {
    if (key === "additionalProperties" || key === "$schema" || key === "$id") {
      continue;
    }
    output[key] = sanitizeSchema(entry);
  }
  if ("properties" in output && output.type === undefined) {
    output.type = "object";
  }
  return output;
}

function buildToolConfig(toolChoice: ModelRequest["toolChoice"]): GeminiToolConfig {
  if (toolChoice === undefined || toolChoice === "auto") {
    return { functionCallingConfig: { mode: "AUTO" } };
  }
  if (toolChoice === "none") {
    return { functionCallingConfig: { mode: "NONE" } };
  }
  if (toolChoice === "required") {
    return { functionCallingConfig: { mode: "ANY" } };
  }
  return {
    functionCallingConfig: {
      mode: "ANY",
      allowedFunctionNames: [toolChoice.name],
    },
  };
}

function mapMessages(messages: readonly Message[]): {
  systemInstruction?: { readonly parts: readonly GeminiTextPart[] };
  contents: GeminiContent[];
} {
  const systemTexts: string[] = [];
  const contents: GeminiContent[] = [];
  const toolCallNames = new Map<string, string>();

  for (const message of messages) {
    if (message.role === "system" || message.role === "developer") {
      systemTexts.push(messageContentToPlainText(message.content));
      continue;
    }

    if (message.role === "user") {
      contents.push({
        role: "user",
        parts: contentToTextParts(message.content),
      });
      continue;
    }

    if (message.role === "assistant") {
      const parts: GeminiPart[] = [];
      const toolCalls = message.toolCalls ?? [];

      if (typeof message.content === "string") {
        if (message.content.length > 0 || toolCalls.length === 0) {
          parts.push({ text: message.content });
        }
      } else {
        parts.push(...contentToTextParts(message.content));
      }

      for (const tc of toolCalls) {
        toolCallNames.set(tc.id, tc.name);
        const thoughtSignature = extractThoughtSignature(tc.providerMetadata);
        parts.push({
          functionCall: {
            name: tc.name,
            args: tc.arguments ?? {},
          },
          ...(thoughtSignature ? { thoughtSignature } : {}),
        });
      }

      if (parts.length === 0) {
        parts.push({ text: "" });
      }

      contents.push({
        role: "model",
        parts,
      });
      continue;
    }

    if (message.role === "tool") {
      const name =
        message.name ??
        (message.toolCallId !== undefined ? toolCallNames.get(message.toolCallId) : undefined) ??
        "unknown_tool";
      const responseText = messageContentToPlainText(message.content);
      contents.push({
        role: "user",
        parts: [
          {
            functionResponse: {
              name,
              response: parseToolResponseObject(responseText),
            },
          },
        ],
      });
    }
  }

  const systemInstruction =
    systemTexts.length > 0 ? { parts: [{ text: systemTexts.join("\n") }] } : undefined;

  return { systemInstruction, contents };
}

export class GeminiNativeProvider implements ModelProvider {
  readonly id = "gemini";
  readonly supports = ["text"] as const;
  readonly honorsMaxOutputTokens = true;
  readonly billing = "paid" as const;
  readonly requestModel: string;

  constructor(model = "gemini-3.5-flash-lite") {
    this.requestModel = model;
  }

  async generate(request: ModelRequest): Promise<ModelResponse> {
    const apiKey = await getGeminiSurrogate();
    const { systemInstruction, contents } = mapMessages(request.messages);

    const requestBody: GeminiGenerateContentRequest = {
      ...(systemInstruction !== undefined ? { systemInstruction } : {}),
      contents,
    };

    if (request.tools.length > 0) {
      requestBody.tools = [
        {
          functionDeclarations: request.tools.map((t) => ({
            name: t.name,
            description: t.description,
            parameters: sanitizeSchema(t.inputSchema),
          })),
        },
      ];
      requestBody.toolConfig = buildToolConfig(request.toolChoice);
    }

    const generationConfig: { temperature?: number; maxOutputTokens?: number } = {};
    if (typeof request.temperature === "number" && Number.isFinite(request.temperature)) {
      generationConfig.temperature = request.temperature;
    }
    if (
      typeof request.maxOutputTokens === "number" &&
      Number.isFinite(request.maxOutputTokens) &&
      request.maxOutputTokens > 0
    ) {
      generationConfig.maxOutputTokens = request.maxOutputTokens;
    }
    if (Object.keys(generationConfig).length > 0) {
      requestBody.generationConfig = generationConfig;
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.requestModel)}:generateContent`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify(requestBody),
      ...(request.signal !== undefined ? { signal: request.signal } : {}),
    });

    if (!res.ok) {
      const bodyText = await res.text();
      throw new Error(`Gemini API ${res.status}: ${bodyText}`);
    }

    const body = (await res.json()) as GeminiGenerateContentResponse;
    const candidate = body.candidates?.[0];
    const parts = candidate?.content?.parts ?? [];

    let content = "";
    const toolCallParts: Array<
      GeminiResponsePart & { functionCall: { name: string; args?: JsonObject } }
    > = [];

    for (const part of parts) {
      if (typeof part.text === "string") {
        content += part.text;
      }
      if (
        part.functionCall !== undefined &&
        part.functionCall !== null &&
        typeof part.functionCall.name === "string"
      ) {
        toolCallParts.push(
          part as GeminiResponsePart & { functionCall: { name: string; args?: JsonObject } },
        );
      }
    }

    const toolCalls: ToolCall[] = toolCallParts.map((part, index) => ({
      id: `gemini-call-${index}`,
      name: part.functionCall.name,
      arguments:
        part.functionCall.args !== undefined &&
        part.functionCall.args !== null &&
        typeof part.functionCall.args === "object" &&
        !Array.isArray(part.functionCall.args)
          ? part.functionCall.args
          : {},
      ...(typeof part.thoughtSignature === "string" && part.thoughtSignature.length > 0
        ? { providerMetadata: { thoughtSignature: part.thoughtSignature } }
        : {}),
    }));

    let usage: ModelResponse["usage"] | undefined;
    if (body.usageMetadata && typeof body.usageMetadata === "object") {
      const meta = body.usageMetadata;
      const definedUsage: {
        inputTokens?: number;
        outputTokens?: number;
        reasoningTokens?: number;
        totalTokens?: number;
      } = {};
      if (typeof meta.promptTokenCount === "number") {
        definedUsage.inputTokens = meta.promptTokenCount;
      }
      if (typeof meta.candidatesTokenCount === "number") {
        definedUsage.outputTokens = meta.candidatesTokenCount;
      }
      if (typeof meta.thoughtsTokenCount === "number") {
        definedUsage.reasoningTokens = meta.thoughtsTokenCount;
      }
      if (typeof meta.totalTokenCount === "number") {
        definedUsage.totalTokens = meta.totalTokenCount;
      }
      if (Object.keys(definedUsage).length > 0) {
        usage = definedUsage;
      }
    }

    return {
      content,
      ...(toolCalls.length > 0 ? { toolCalls } : {}),
      ...(usage !== undefined ? { usage } : {}),
      raw: body,
    };
  }
}
