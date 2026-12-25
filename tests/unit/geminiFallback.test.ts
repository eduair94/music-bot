import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeCredits, type ClaudeCreditsOptions } from "../../shared/ai/claudeCredits";
import { geminiModelFor, toGeminiBody } from "../../shared/ai/gemini";

const KEY = "test-gemini-key";
const usageMetadata = { promptTokenCount: 1000, candidatesTokenCount: 60, thoughtsTokenCount: 40 };
/** 1,000 in and 100 out on the cheapest model. */
const FLASH_LITE_COST = 1000 * (0.3 / 1e6) + 100 * (2.5 / 1e6);

const says = (text: string, finishReason?: string) => ({
  candidates: [{ content: { role: "model", parts: [{ text }] }, ...(finishReason ? { finishReason } : {}) }],
  usageMetadata
});

/** An event stream cut in pieces of `size` bytes, so lines and letters arrive split. */
function sse(events: unknown[], size = 7): Response {
  const bytes = new TextEncoder().encode(events.map((e) => `data: ${JSON.stringify(e)}\r\n\r\n`).join(""));
  return new Response(
    new ReadableStream({
      start(controller) {
        for (let i = 0; i < bytes.length; i += size) controller.enqueue(bytes.slice(i, i + size));
        controller.close();
      }
    })
  );
}

const apiAnswer = (status: number, message: string) => new Response(JSON.stringify({ error: { code: status, message } }), { status });

const jsonRequest = { feature: "characters_chat", model: "haiku", system: "Be brief.", prompt: "Hi", schema: { type: "object" }, maxTokens: 600 };
const streamRequest = { feature: "site_assistant", body: { model: "haiku", max_tokens: 2048, messages: [{ role: "user", content: "Hi" }] } };

describe("Gemini fallback", () => {
  const fetchMock = vi.fn<typeof fetch>();
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    warn.mockRestore();
  });

  /** A pool of two Claude keys whose calls all end in `claudeError`. */
  function pool(claudeError: unknown, opts: Partial<ClaudeCreditsOptions> & { spend?: Record<string, number> } = {}) {
    const { spend = {}, ...rest } = opts;
    const store = { spendByKey: vi.fn(async () => spend), record: vi.fn(async (_row: any) => undefined) };
    const claude = vi.fn(async (): Promise<any> => {
      throw claudeError;
    });
    const credits = new ClaudeCredits({
      keys: [
        { label: "a", apiKey: "ka" },
        { label: "b", apiKey: "kb" }
      ],
      subscriptionApiKey: "",
      geminiApiKey: KEY,
      store,
      makeClient: () => ({ beta: { messages: { create: claude, stream: () => ({ on: () => undefined, finalMessage: claude }) } } }) as any,
      ...rest
    });
    return { credits, store, claude };
  }

  const noCredit = { status: 400, message: "Your credit balance is too low to access the Anthropic API." };

  it("answers with Gemini when no Claude key has credit, and records its cost under its own label", async () => {
    const { credits, store, claude } = pool(noCredit);
    fetchMock.mockResolvedValueOnce(sse([says('{"reply":'), says('"¡hola!"}', "STOP")]));
    const result = await credits.generateJson<{ reply: string }>(jsonRequest);

    expect(result).toMatchObject({ data: { reply: "¡hola!" }, key: "gemini", model: "gemini-3.5-flash-lite", inputTokens: 1000, outputTokens: 100 });
    expect(claude).toHaveBeenCalledTimes(2);
    expect(store.record).toHaveBeenCalledTimes(1);
    const row = store.record.mock.calls[0][0];
    expect(row).toMatchObject({ key: "gemini", feature: "characters_chat", model: "gemini-3.5-flash-lite", inputTokens: 1000, outputTokens: 100 });
    expect(row.costUsd).toBeCloseTo(FLASH_LITE_COST, 10);

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("/gemini-3.5-flash-lite:streamGenerateContent");
    expect(String(url)).not.toContain(KEY);
    expect(init?.headers).toMatchObject({ "x-goog-api-key": KEY });
    expect(JSON.parse(String(init?.body))).toMatchObject({
      systemInstruction: { parts: [{ text: "Be brief." }] },
      contents: [{ role: "user", parts: [{ text: "Hi" }] }],
      generationConfig: { responseFormat: { text: { mimeType: "APPLICATION_JSON", schema: { type: "object" } } } }
    });
  });

  it.each([
    ["rejected keys", { status: 401, message: "invalid x-api-key" }],
    ["rate limits", { status: 429, message: "rate limited" }],
    ["an outage", { status: 529, message: "overloaded" }],
    ["a timeout", { message: "Request timed out." }]
  ])("covers %s", async (_name, error) => {
    const { credits } = pool(error);
    fetchMock.mockResolvedValueOnce(sse([says("{}", "STOP")]));
    await expect(credits.generateJson(jsonRequest)).resolves.toMatchObject({ key: "gemini" });
  });

  it("comes after the subscription", async () => {
    const answers = pool(noCredit, { subscriptionApiKey: "sub" });
    const answered = { model: "claude-haiku-5-5", stop_reason: "end_turn", usage: {}, content: [{ type: "text", text: "{}" }] };
    answers.claude.mockRejectedValueOnce(noCredit).mockRejectedValueOnce(noCredit).mockResolvedValueOnce(answered);
    await expect(answers.credits.generateJson(jsonRequest)).resolves.toMatchObject({ key: "subscription" });
    expect(fetchMock).not.toHaveBeenCalled();

    const fails = pool(noCredit, { subscriptionApiKey: "sub" });
    fetchMock.mockResolvedValueOnce(sse([says("{}", "STOP")]));
    await expect(fails.credits.generateJson(jsonRequest)).resolves.toMatchObject({ key: "gemini" });
    expect(fails.claude).toHaveBeenCalledTimes(3);
  });

  it("covers an empty pool and keys over their monthly cap", async () => {
    fetchMock.mockImplementation(async () => sse([says("{}", "STOP")]));
    const empty = pool(noCredit, { keys: [] });
    expect(empty.credits.configured).toBe(true);
    await expect(empty.credits.generateJson(jsonRequest)).resolves.toMatchObject({ key: "gemini" });
    const capped = pool(noCredit, { spend: { a: 90, b: 91 } });
    await expect(capped.credits.generateJson(jsonRequest)).resolves.toMatchObject({ key: "gemini" });
    expect(capped.claude).not.toHaveBeenCalled();
  });

  it("is not called once its own monthly cap is reached", async () => {
    const { credits } = pool(noCredit, { spend: { gemini: 10 } });
    await expect(credits.generateJson(jsonRequest)).rejects.toMatchObject({ reason: "unavailable" });
    await expect(credits.streamMessage(streamRequest)).rejects.toMatchObject({ reason: "unavailable" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is not called when the month's spend can't be read", async () => {
    const { credits, store } = pool(noCredit, { keys: [] });
    store.spendByKey.mockRejectedValueOnce(new Error("mongo down"));
    await expect(credits.generateJson(jsonRequest)).rejects.toMatchObject({ reason: "unavailable" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is not called for a request Claude rejects as malformed", async () => {
    const { credits, claude } = pool({ status: 400, message: "max_tokens: must be positive" });
    await expect(credits.generateJson(jsonRequest)).rejects.toMatchObject({ reason: "error" });
    await expect(credits.streamMessage(streamRequest)).rejects.toMatchObject({ reason: "error" });
    expect(claude).toHaveBeenCalledTimes(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is not called for a request the subscription rejects as malformed", async () => {
    const { credits, claude } = pool({ status: 400, message: "max_tokens: must be positive" }, { keys: [], subscriptionApiKey: "sub" });
    await expect(credits.generateJson(jsonRequest)).rejects.toMatchObject({ reason: "unavailable" });
    await expect(credits.streamMessage(streamRequest)).rejects.toMatchObject({ reason: "unavailable" });
    expect(claude).toHaveBeenCalledTimes(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never logs the key, not even when Google repeats it", async () => {
    const { credits } = pool(noCredit);
    fetchMock.mockResolvedValueOnce(apiAnswer(403, `Permission denied: Consumer 'api_key:${KEY}' has been suspended.`));
    await expect(credits.generateJson(jsonRequest)).rejects.toMatchObject({ name: "ClaudeCallError" });
    const logged = warn.mock.calls.flat().join(" ");
    expect(logged).toContain("api_key:***");
    expect(logged).not.toContain(KEY);
  });

  it("is not called for a refusal", async () => {
    const { credits, claude } = pool(noCredit);
    claude.mockResolvedValue({ model: "claude-haiku-5-5", stop_reason: "refusal", usage: {}, content: [] });
    await expect(credits.generateJson(jsonRequest)).rejects.toMatchObject({ reason: "refused" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("changes nothing without a key", async () => {
    vi.stubEnv("GEMINI_FALLBACK_API_KEY", "");
    const { credits } = pool(noCredit, { geminiApiKey: undefined });
    await expect(credits.generateJson(jsonRequest)).rejects.toMatchObject({ reason: "unavailable" });
    expect(pool(noCredit, { keys: [], geminiApiKey: undefined }).credits.configured).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("still answers when the usage row can't be written", async () => {
    const { credits, store } = pool(noCredit);
    store.record.mockRejectedValueOnce(new Error("mongo down"));
    fetchMock.mockResolvedValueOnce(sse([says("{}", "STOP")]));
    await expect(credits.generateJson(jsonRequest)).resolves.toMatchObject({ key: "gemini" });
  });

  it("rests a key Google rejects and reports the error the caller always got", async () => {
    const { credits } = pool({ status: 529, message: "overloaded" });
    fetchMock.mockResolvedValue(apiAnswer(400, "API key not valid. Please pass a valid API key."));
    await expect(credits.generateJson(jsonRequest)).rejects.toMatchObject({ reason: "error", message: "overloaded" });
    await expect(credits.generateJson(jsonRequest)).rejects.toMatchObject({ reason: "error", message: "overloaded" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports refusals, cut answers and dead ends the way Claude's are reported, and bills them", async () => {
    const { credits, store } = pool(noCredit);
    fetchMock.mockResolvedValueOnce(sse([{ promptFeedback: { blockReason: "SAFETY" }, usageMetadata }]));
    await expect(credits.generateJson(jsonRequest)).rejects.toMatchObject({ reason: "refused" });
    fetchMock.mockResolvedValueOnce(sse([says('{"a', "MAX_TOKENS")]));
    await expect(credits.generateJson(jsonRequest)).rejects.toMatchObject({ reason: "truncated" });
    fetchMock.mockResolvedValueOnce(sse([says("", "OTHER")]));
    await expect(credits.generateJson(jsonRequest)).rejects.toMatchObject({ reason: "unavailable" });
    expect(store.record.mock.calls.map(([row]) => row.key)).toEqual(["gemini", "gemini", "gemini"]);
  });

  it("streams the text as it comes", async () => {
    const { credits, store } = pool(noCredit);
    fetchMock.mockResolvedValueOnce(sse([says("Hola "), says("mundo", "STOP")]));
    const deltas: string[] = [];
    const result = await credits.streamMessage({ ...streamRequest, onText: (d) => deltas.push(d) });
    expect(deltas).toEqual(["Hola ", "mundo"]);
    expect(result.message).toMatchObject({ stop_reason: "end_turn", content: [{ type: "text", text: "Hola mundo" }] });
    expect(store.record).toHaveBeenCalledWith(expect.objectContaining({ key: "gemini", feature: "site_assistant" }));
  });

  it("does not replay an answer that broke half-way", async () => {
    const { credits, store } = pool(noCredit);
    fetchMock.mockResolvedValueOnce(sse([says("Hola ")]));
    await expect(credits.streamMessage(streamRequest)).rejects.toMatchObject({ reason: "error" });
    expect(store.record).toHaveBeenCalledTimes(1);
  });

  it("reports the visitor's abort as aborted", async () => {
    const { credits } = pool(noCredit);
    const ctl = new AbortController();
    fetchMock.mockImplementationOnce(async (_url, init) => {
      ctl.abort();
      throw init?.signal?.reason;
    });
    await expect(credits.streamMessage({ ...streamRequest, signal: ctl.signal })).rejects.toMatchObject({ reason: "aborted" });
  });

  it("carries a tool round: the call comes back as Claude's, and its result goes out with Gemini's signature", async () => {
    const { credits } = pool(noCredit);
    const user = { role: "user", content: "Skip this song" };
    const tools = [{ name: "skip", description: "Skips", strict: true, input_schema: { type: "object", properties: { guildId: { type: "string" } } } }];
    const calls = [
      { functionCall: { id: "abc-1", name: "skip", args: { guildId: "1" } }, thoughtSignature: "signed" },
      { functionCall: { id: "abc-2", name: "skip", args: { guildId: "2" } } }
    ];
    fetchMock.mockResolvedValueOnce(sse([{ candidates: [{ content: { parts: calls }, finishReason: "STOP" }], usageMetadata }]));
    const first = await credits.streamMessage({ feature: "site_assistant", body: { ...streamRequest.body, tools, messages: [user] } });
    expect(first.message.stop_reason).toBe("tool_use");
    // Exactly Claude's fields: it may be the one that answers the next round.
    expect(first.message.content).toEqual([
      { type: "tool_use", id: "abc-1", name: "skip", input: { guildId: "1" } },
      { type: "tool_use", id: "abc-2", name: "skip", input: { guildId: "2" } }
    ]);

    fetchMock.mockResolvedValueOnce(sse([says("Done", "STOP")]));
    const results = [
      { type: "tool_result", tool_use_id: "abc-1", content: '{"ok":true}', is_error: false },
      { type: "tool_result", tool_use_id: "abc-2", content: '{"ok":false}', is_error: true }
    ];
    const messages = [user, { role: "assistant", content: first.message.content }, { role: "user", content: results }];
    await credits.streamMessage({ feature: "site_assistant", body: { ...streamRequest.body, tools, messages } });
    const sent = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(sent.contents.slice(1)).toEqual([
      { role: "model", parts: calls },
      {
        role: "user",
        parts: [
          { functionResponse: { id: "abc-1", name: "skip", response: { output: '{"ok":true}' } } },
          { functionResponse: { id: "abc-2", name: "skip", response: { error: '{"ok":false}' } } }
        ]
      }
    ]);
  });
});

describe("toGeminiBody", () => {
  it("picks the model that does the same work", () => {
    expect(["haiku", "claude-haiku-5-5", "sonnet", "opus", "claude-fable-5-2"].map(geminiModelFor)).toEqual([
      "gemini-3.5-flash-lite",
      "gemini-3.5-flash-lite",
      "gemini-3.8-flash",
      "gemini-4-neon",
      "gemini-4-neon"
    ]);
  });

  it("translates the site assistant's request", () => {
    const body = toGeminiBody(
      {
        max_tokens: 2048,
        system: [{ type: "text", text: "Rules", cache_control: { type: "ephemeral" } }],
        tools: [
          { name: "list", description: "Lists", strict: true, input_schema: { type: "object", properties: {}, additionalProperties: false } },
          { name: "play", description: "Plays", strict: true, input_schema: { type: "object", properties: { q: { type: "string" } } } }
        ],
        tool_choice: { type: "auto" },
        output_config: { effort: "low" },
        messages: [
          {
            role: "user",
            content: [
              { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } },
              { type: "image", source: { type: "base64", media_type: "image/gif", data: "BBBB" } },
              { type: "text", text: "What is this?" }
            ]
          },
          { role: "system", content: "Page: /servers" },
          // A round Claude started before its keys ran out.
          { role: "assistant", content: [{ type: "thinking", thinking: "…", signature: "x" }, { type: "tool_use", id: "toolu_1", name: "list", input: {} }] },
          { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "[]", is_error: false }] }
        ]
      },
      "gemini-3.5-flash-lite"
    );
    expect(body).toEqual({
      systemInstruction: { parts: [{ text: "Rules" }, { text: "Page: /servers" }] },
      contents: [
        {
          role: "user",
          parts: [{ inlineData: { mimeType: "image/png", data: "AAAA" } }, { text: expect.stringContaining("cannot read") }, { text: "What is this?" }]
        },
        { role: "model", parts: [{ functionCall: { id: "toolu_1", name: "list", args: {} }, thoughtSignature: "skip_thought_signature_validator" }] },
        { role: "user", parts: [{ functionResponse: { id: "toolu_1", name: "list", response: { output: "[]" } } }] }
      ],
      tools: [
        {
          functionDeclarations: [
            { name: "list", description: "Lists" },
            { name: "play", description: "Plays", parametersJsonSchema: { type: "object", properties: { q: { type: "string" } } } }
          ]
        }
      ],
      toolConfig: { functionCallingConfig: { mode: "VALIDATED" } },
      generationConfig: { maxOutputTokens: 2048, thinkingConfig: { thinkingLevel: "MINIMAL" } }
    });
  });

  it("turns tools off when the caller does, and leaves room for thinking that can't be turned off", () => {
    const tools = [{ name: "list", description: "Lists", input_schema: {} }];
    const body = toGeminiBody({ max_tokens: 1000, tools, tool_choice: { type: "none" }, messages: [{ role: "user", content: "Hi" }] }, "gemini-4-neon");
    expect(body.toolConfig.functionCallingConfig.mode).toBe("NONE");
    expect(body.generationConfig).toEqual({ maxOutputTokens: 3000, thinkingConfig: { thinkingLevel: "LOW" } });
  });
});
