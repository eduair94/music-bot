/**
 * Gemini behind the two Messages calls ClaudeCredits makes (`beta.messages.create`
 * and `.stream`), so the pool can use it as one more key when no Claude key
 * answers. It takes the same request body and returns the same message: text,
 * tool calls and tool results, images, structured output, stop reason, usage.
 * Callers never learn which provider wrote the answer, except by `model`.
 *
 * Plain fetch, no SDK. Fields: https://ai.google.dev/api/generate-content/generate-content
 * and, for the signatures, https://ai.google.dev/gemini-api/docs/thought-signatures
 */

const API_URL = "https://generativelanguage.googleapis.com/v1beta/models";
/** What the Anthropic SDK allows a call that sets no timeout. */
const DEFAULT_TIMEOUT_MS = 600_000;

type Json = Record<string, any>;
type ThinkingLevel = "MINIMAL" | "LOW" | "MEDIUM" | "HIGH";

/** USD per token (the output price covers the thinking) and the least thinking each model takes. */
const MODELS = {
  "gemini-3.5-flash-lite": { input: 0.3 / 1e6, output: 2.5 / 1e6, leastThinking: "MINIMAL" },
  "gemini-3.8-flash": { input: 1.5 / 1e6, output: 7.5 / 1e6, leastThinking: "LOW" },
  "gemini-4-neon": { input: 3 / 1e6, output: 15 / 1e6, leastThinking: "LOW" }
} as const satisfies Record<string, { input: number; output: number; leastThinking: ThinkingLevel }>;
export type GeminiModel = keyof typeof MODELS;

export const GEMINI_PRICING: Record<string, { input: number; output: number }> = MODELS;

/** The Gemini model that does the work of a Claude tier or id; anything but Haiku and Sonnet counts as Opus work. */
export function geminiModelFor(claudeModel: string): GeminiModel {
  if (/haiku/i.test(claudeModel)) return "gemini-3.5-flash-lite";
  if (/sonnet/i.test(claudeModel)) return "gemini-3.8-flash";
  return "gemini-4-neon";
}

/**
 * Room for the thinking of a model that can't go without it. `maxOutputTokens`
 * covers thinking and answer, and the callers sized `max_tokens` for the answer.
 */
const THINKING_ROOM_TOKENS = 2000;

/** Image types Gemini reads; the assistant also takes GIF. */
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const UNREADABLE_IMAGE = "[An image is attached here in a format you cannot read. Ask for a PNG or JPEG if you need it.]";

/**
 * Gemini signs its tool calls and rejects the next request of the same turn
 * when the signature is missing. Claude rejects unknown fields, so it is kept
 * next to the block and not in it.
 */
const signatures = new WeakMap<object, string>();
/** The documented stand-in for a call that another model made. */
const FOREIGN_CALL_SIGNATURE = "skip_thought_signature_validator";

const blocksOf = (content: unknown): Json[] =>
  typeof content === "string" ? (content ? [{ type: "text", text: content }] : []) : Array.isArray(content) ? content : [];

const textOf = (content: unknown): string =>
  blocksOf(content)
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n");

function toParts(content: unknown, toolNames: Map<string, string>): Json[] {
  const parts: Json[] = [];
  let calls = 0;
  for (const block of blocksOf(content)) {
    if (block.type === "text") {
      parts.push({ text: block.text });
    } else if (block.type === "image") {
      const { media_type: mimeType, data } = block.source;
      parts.push(IMAGE_TYPES.has(mimeType) ? { inlineData: { mimeType, data } } : { text: UNREADABLE_IMAGE });
    } else if (block.type === "tool_use") {
      toolNames.set(block.id, block.name);
      // Only the first of the calls made together carries a signature.
      const signature = signatures.get(block) ?? (calls === 0 ? FOREIGN_CALL_SIGNATURE : undefined);
      calls++;
      parts.push({ functionCall: { id: block.id, name: block.name, args: block.input ?? {} }, ...(signature ? { thoughtSignature: signature } : {}) });
    } else if (block.type === "tool_result") {
      const response = { [block.is_error ? "error" : "output"]: textOf(block.content) };
      parts.push({ functionResponse: { id: block.tool_use_id, name: toolNames.get(block.tool_use_id) ?? "", response } });
    }
    // Anything else (Claude's thinking) means nothing to Gemini.
  }
  return parts;
}

function toFunction(tool: Json): Json {
  const takesInput = Object.keys(tool.input_schema?.properties ?? {}).length > 0;
  return { name: tool.name, description: tool.description, ...(takesInput ? { parametersJsonSchema: tool.input_schema } : {}) };
}

/** VALIDATED keeps the calls to their schema, as `strict` tools do. */
function callingMode(body: Json): string {
  if (body.tool_choice?.type === "none") return "NONE";
  return body.tools.some((tool: Json) => tool.strict) ? "VALIDATED" : "AUTO";
}

function thinkingLevel(effort: string | undefined, model: GeminiModel): ThinkingLevel {
  if (effort === undefined || effort === "low") return MODELS[model].leastThinking;
  return effort === "medium" ? "MEDIUM" : "HIGH";
}

/** Pure: a Messages body as a generateContent body. `system` messages join the system instruction. */
export function toGeminiBody(body: Json, model: GeminiModel): Json {
  const messages: Json[] = body.messages ?? [];
  const system = [body.system, ...messages.filter((m) => m.role === "system").map((m) => m.content)].map(textOf).filter(Boolean);
  const toolNames = new Map<string, string>();
  const contents = messages
    .filter((m) => m.role !== "system")
    .map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: toParts(m.content, toolNames) }))
    .filter((content) => content.parts.length > 0);
  const schema = body.output_config?.format?.schema;
  const level = thinkingLevel(body.output_config?.effort, model);
  return {
    ...(system.length ? { systemInstruction: { parts: system.map((text) => ({ text })) } } : {}),
    contents,
    ...(body.tools?.length
      ? { tools: [{ functionDeclarations: body.tools.map(toFunction) }], toolConfig: { functionCallingConfig: { mode: callingMode(body) } } }
      : {}),
    generationConfig: {
      maxOutputTokens: body.max_tokens + (level === "MINIMAL" ? 0 : THINKING_ROOM_TOKENS),
      thinkingConfig: { thinkingLevel: level },
      ...(schema ? { responseFormat: { text: { mimeType: "APPLICATION_JSON", schema } } } : {})
    }
  };
}

/**
 * An API error with the status ClaudeCredits reads the same way from Claude:
 * Gemini answers 400 to a bad key and may answer 429 to an empty prepaid balance.
 */
function apiError(apiKey: string, status: number, text: string, headers?: Headers): Error {
  // Google names the key in some errors ("Consumer 'api_key:...' has been suspended"), and callers log this one.
  const message = text.replaceAll(apiKey, "***");
  let meaning = status;
  if (status === 400 && /API_KEY_INVALID|API key (not valid|expired)/i.test(message)) meaning = 401;
  if (status === 429 && /credits? (are|is) depleted|prepay/i.test(message)) meaning = 402;
  return Object.assign(new Error(`Gemini ${status}: ${message.slice(0, 300)}`), { status: meaning, headers });
}

/** The `data:` lines of a server-sent event stream, parsed. */
async function* events(body: ReadableStream<Uint8Array>): AsyncGenerator<Json> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      const lines = pending.split("\n");
      pending = done ? "" : (lines.pop() ?? "");
      for (const line of lines) if (line.startsWith("data:")) yield JSON.parse(line.slice(5));
      if (done) return;
    }
  } finally {
    // Hangs up when the caller stopped early; the read error, if any, is already on its way up.
    reader.cancel().catch(() => undefined);
  }
}

/** Finish reasons that mean the model, or Google's filter, declined to answer. */
const DECLINED = new Set(["SAFETY", "RECITATION", "LANGUAGE", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII"]);
/** The ids Claude takes back in a `tool_use` block, should it answer the next round. */
const TOOL_ID = /^[a-zA-Z0-9_-]+$/;

type Listener = (payload: any) => void;

/** The part of the SDK's MessageStream that ClaudeCredits uses. The request goes out on `finalMessage()`. */
class GeminiStream {
  /** The answer so far; `usage` holds what Gemini has reported as billed. */
  currentMessage: Json | undefined;
  private readonly listeners: Record<string, Listener[]> = {};

  constructor(
    private readonly apiKey: string,
    private readonly body: Json,
    private readonly options: { signal?: AbortSignal; timeout?: number }
  ) {}

  on(event: string, listener: Listener): this {
    (this.listeners[event] ??= []).push(listener);
    return this;
  }

  private emit(event: string, payload: unknown): void {
    for (const listener of this.listeners[event] ?? []) listener(payload);
  }

  async finalMessage(): Promise<Json> {
    const model = geminiModelFor(String(this.body.model));
    const timeout = AbortSignal.timeout(this.options.timeout ?? DEFAULT_TIMEOUT_MS);
    const response = await fetch(`${API_URL}/${model}:streamGenerateContent?alt=sse`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": this.apiKey },
      body: JSON.stringify(toGeminiBody(this.body, model)),
      signal: this.options.signal ? AbortSignal.any([this.options.signal, timeout]) : timeout
    });
    if (!response.ok || !response.body) throw apiError(this.apiKey, response.status, await response.text().catch(() => ""), response.headers);

    const content: Json[] = [];
    const message: Json = { model, role: "assistant", stop_reason: null, content, usage: { input_tokens: 0, output_tokens: 0 } };
    this.currentMessage = message;
    let finish = "";
    for await (const event of events(response.body)) {
      if (event.error) throw apiError(this.apiKey, event.error.code, String(event.error.message));
      this.emit("streamEvent", event);
      if (event.usageMetadata) message.usage = toUsage(event.usageMetadata);
      if (event.promptFeedback?.blockReason) finish = "PROHIBITED_CONTENT";
      const candidate = event.candidates?.[0];
      for (const part of candidate?.content?.parts ?? []) this.addPart(content, part);
      finish = candidate?.finishReason || finish;
    }
    message.stop_reason = stopReason(finish, content);
    return message;
  }

  private addPart(content: Json[], part: Json): void {
    if (part.functionCall) {
      const { id, name, args } = part.functionCall;
      const block = { type: "tool_use", id: TOOL_ID.test(id ?? "") ? id : `call_${crypto.randomUUID()}`, name, input: args ?? {} };
      if (part.thoughtSignature) signatures.set(block, part.thoughtSignature);
      content.push(block);
    } else if (part.text && !part.thought) {
      const last = content[content.length - 1];
      if (last?.type === "text") last.text += part.text;
      else content.push({ type: "text", text: part.text });
      this.emit("text", part.text);
    }
  }
}

function toUsage(u: Json): Json {
  const cached = u.cachedContentTokenCount || 0;
  return {
    input_tokens: (u.promptTokenCount || 0) + (u.toolUsePromptTokenCount || 0) - cached,
    cache_read_input_tokens: cached,
    output_tokens: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0)
  };
}

function stopReason(finish: string, content: Json[]): string {
  if (finish === "MAX_TOKENS") return "max_tokens";
  if (DECLINED.has(finish)) return "refusal";
  // A malformed tool call, an unnamed failure, or a stream that was cut: there is no answer to use.
  if (finish !== "STOP") throw new Error(`Gemini stopped without an answer (${finish || "no finish reason"})`);
  return content.some((block) => block.type === "tool_use") ? "tool_use" : "end_turn";
}

/** The slice of the Anthropic client that ClaudeCredits calls, answered by Gemini. */
export function geminiClient(apiKey: string) {
  const stream = (body: Json, options: { signal?: AbortSignal; timeout?: number } = {}) => new GeminiStream(apiKey, body, options);
  const create = async (body: Json, options?: { timeout?: number }) => {
    const call = stream(body, options);
    try {
      return await call.finalMessage();
    } catch (error: any) {
      // A failure half-way is billed all the same.
      throw Object.assign(error, { partialMessage: call.currentMessage });
    }
  };
  return { beta: { messages: { stream, create } } };
}
