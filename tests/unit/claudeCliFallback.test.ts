import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeCredits } from "../../shared/ai/claudeCredits";

const CREDIT_KEY = "credit-key";
const SUBSCRIPTION_KEY = "subscription-key";
const jsonRequest = {
  feature: "characters_chat",
  model: "haiku",
  system: "Be brief.",
  prompt: "Hi",
  schema: { type: "object", properties: { reply: { type: "string" } } },
  maxTokens: 600,
  effort: "low" as const
};
const streamRequest = {
  feature: "site_assistant",
  body: { model: "haiku", max_tokens: 2048, messages: [{ role: "user", content: "Hi" }] }
};
const noCredit = { status: 400, message: "Your credit balance is too low to access the Anthropic API." };

const jsonAnswer = (text = '{"reply":"hola"}', stopReason = "end_turn") => ({
  model: "claude-haiku-5-5",
  stop_reason: stopReason,
  usage: { input_tokens: 100, output_tokens: 50 },
  content: [{ type: "text", text }]
});
const streamAnswer = (text = "hola") => ({
  model: "claude-haiku-5-5",
  stop_reason: "end_turn",
  usage: { input_tokens: 100, output_tokens: 50 },
  content: [{ type: "text", text }]
});

type StreamScript = {
  events?: Array<["streamEvent", unknown] | ["text", string]>;
  currentMessage?: unknown;
  message?: unknown;
  error?: unknown;
};

function fakeStream(script: StreamScript) {
  const listeners: Record<string, Array<(...args: any[]) => void>> = {};
  const fake: any = {
    currentMessage: script.currentMessage,
    on(event: string, fn: (...args: any[]) => void) {
      (listeners[event] ??= []).push(fn);
      return fake;
    },
    async finalMessage() {
      for (const [event, payload] of script.events ?? []) listeners[event]?.forEach((fn) => fn(payload));
      if (script.error) throw script.error;
      return script.message;
    }
  };
  return fake;
}

type Behavior = {
  creditJson?: () => Promise<any>;
  subscriptionJson?: () => Promise<any>;
  creditStream?: StreamScript;
  subscriptionStream?: StreamScript;
};

function pool(behavior: Behavior, keys = [{ label: "credit", apiKey: CREDIT_KEY }]) {
  const calls: string[] = [];
  const baseUrls: Array<string | undefined> = [];
  const jsonBodies: any[] = [];
  const streamOptions: any[] = [];
  const store = { spendByKey: vi.fn(async () => ({})), record: vi.fn(async (_row: any) => undefined) };
  const credits = new ClaudeCredits({
    keys,
    subscriptionApiKey: SUBSCRIPTION_KEY,
    store,
    makeClient: (apiKey, baseURL) => {
      const subscription = apiKey === SUBSCRIPTION_KEY;
      baseUrls.push(baseURL);
      return {
        beta: {
          messages: {
            create: async (body: any) => {
              calls.push(subscription ? "subscription" : "credit");
              jsonBodies.push(body);
              const answer = subscription ? behavior.subscriptionJson : behavior.creditJson;
              if (!answer) throw new Error("unexpected JSON call");
              return answer();
            },
            stream: (_body: any, options: any) => {
              calls.push(subscription ? "subscription" : "credit");
              streamOptions.push(options);
              const script = subscription ? behavior.subscriptionStream : behavior.creditStream;
              if (!script) throw new Error("unexpected stream call");
              return fakeStream(script);
            }
          }
        }
      } as any;
    }
  });
  return { credits, calls, baseUrls, jsonBodies, streamOptions, store };
}

describe("Claude subscription JSON routing", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => undefined));
  afterEach(() => vi.restoreAllMocks());

  it("uses credit keys first and never loads the subscription", async () => {
    const { credits, calls } = pool({
      creditJson: async () => jsonAnswer(),
      subscriptionJson: async () => jsonAnswer()
    });
    await expect(credits.generateJson(jsonRequest)).resolves.toMatchObject({ key: "credit", data: { reply: "hola" } });
    expect(calls).toEqual(["credit"]);
  });

  it("uses the subscription after credit exhaustion, with every request feature and zero estimated spend", async () => {
    const { credits, calls, baseUrls, jsonBodies, store } = pool({
      creditJson: async () => {
        throw noCredit;
      },
      subscriptionJson: async () => jsonAnswer()
    });
    const result = await credits.generateJson<{ reply: string }>(jsonRequest);
    expect(result).toMatchObject({
      key: "subscription",
      data: { reply: "hola" },
      inputTokens: 100,
      outputTokens: 50,
      costUsd: 0
    });
    expect(calls).toEqual(["credit", "subscription"]);
    expect(baseUrls).toEqual([undefined, "https://claude-api.checkleaked.com"]);
    expect(jsonBodies[1]).toMatchObject({
      model: "claude-haiku-5-5",
      max_tokens: 600,
      system: "Be brief.",
      output_config: { effort: "low", format: { type: "json_schema", schema: jsonRequest.schema } }
    });
    expect(store.record).toHaveBeenCalledWith(
      expect.objectContaining({ key: "subscription", inputTokens: 100, outputTokens: 50, costUsd: 0 })
    );
  });

  it("covers a credit-provider outage", async () => {
    const { credits, calls } = pool({
      creditJson: async () => {
        throw { status: 529, message: "overloaded" };
      },
      subscriptionJson: async () => jsonAnswer()
    });
    await expect(credits.generateJson(jsonRequest)).resolves.toMatchObject({ key: "subscription" });
    expect(calls).toEqual(["credit", "subscription"]);
  });

  it("serves with no credit keys and does not read the paid-credit cap", async () => {
    const { credits, calls, store } = pool({ subscriptionJson: async () => jsonAnswer() }, []);
    expect(credits.configured).toBe(true);
    await expect(credits.generateJson(jsonRequest)).resolves.toMatchObject({ key: "subscription" });
    expect(calls).toEqual(["subscription"]);
    expect(store.spendByKey).not.toHaveBeenCalled();
  });

  it("returns the normal failure after subscription failure so a later provider can resume", async () => {
    const { credits, calls } = pool({
      creditJson: async () => {
        throw noCredit;
      },
      subscriptionJson: async () => {
        throw { status: 401, message: "bad subscription key" };
      }
    });
    await expect(credits.generateJson(jsonRequest)).rejects.toMatchObject({ reason: "unavailable" });
    expect(calls).toEqual(["credit", "subscription"]);
  });

  it("does not send a malformed request to the subscription", async () => {
    const { credits, calls } = pool({
      creditJson: async () => {
        throw { status: 400, message: "max_tokens must be positive" };
      },
      subscriptionJson: async () => jsonAnswer()
    });
    await expect(credits.generateJson(jsonRequest)).rejects.toMatchObject({ reason: "error" });
    expect(calls).toEqual(["credit"]);
  });

  it("keeps truncation semantics and records subscription tokens without spend", async () => {
    const { credits, store } = pool({
      creditJson: async () => {
        throw noCredit;
      },
      subscriptionJson: async () => jsonAnswer('{"reply"', "max_tokens")
    });
    await expect(credits.generateJson(jsonRequest)).rejects.toMatchObject({ reason: "truncated" });
    expect(store.record).toHaveBeenCalledWith(expect.objectContaining({ key: "subscription", costUsd: 0 }));
  });
});

describe("Claude subscription stream routing", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => undefined));
  afterEach(() => vi.restoreAllMocks());

  it("keeps a successful credit stream on credits", async () => {
    const { credits, calls } = pool({
      creditStream: { message: streamAnswer() },
      subscriptionStream: { message: streamAnswer() }
    });
    await expect(credits.streamMessage(streamRequest)).resolves.toMatchObject({ key: "credit" });
    expect(calls).toEqual(["credit"]);
  });

  it("streams from the subscription after credit exhaustion and forwards deltas", async () => {
    const { credits, calls, store } = pool({
      creditStream: { error: noCredit },
      subscriptionStream: {
        events: [
          ["streamEvent", { type: "content_block_delta" }],
          ["text", "hola"]
        ],
        message: streamAnswer()
      }
    });
    const deltas: string[] = [];
    const result = await credits.streamMessage({ ...streamRequest, onText: (delta) => deltas.push(delta) });
    expect(result).toMatchObject({ key: "subscription", costUsd: 0 });
    expect(deltas).toEqual(["hola"]);
    expect(calls).toEqual(["credit", "subscription"]);
    expect(store.record).toHaveBeenCalledWith(expect.objectContaining({ key: "subscription", costUsd: 0 }));
  });

  it("returns the normal failure when the subscription stream fails before starting", async () => {
    const { credits, calls } = pool({
      creditStream: { error: noCredit },
      subscriptionStream: { error: { status: 503, message: "gateway down" } }
    });
    await expect(credits.streamMessage(streamRequest)).rejects.toMatchObject({ reason: "unavailable" });
    expect(calls).toEqual(["credit", "subscription"]);
  });

  it("does not replay a subscription stream that broke after starting", async () => {
    const { credits, calls, store } = pool({
      creditStream: { error: noCredit },
      subscriptionStream: {
        events: [["streamEvent", { type: "message_start" }]],
        currentMessage: { model: "claude-haiku-5-5", usage: { input_tokens: 100, output_tokens: 20 } },
        error: { status: 500, message: "stream broke" }
      }
    });
    await expect(credits.streamMessage(streamRequest)).rejects.toMatchObject({ reason: "error" });
    expect(calls).toEqual(["credit", "subscription"]);
    expect(store.record).toHaveBeenCalledWith(
      expect.objectContaining({ key: "subscription", inputTokens: 100, outputTokens: 20, costUsd: 0 })
    );
  });

  it("forwards the abort signal and timeout to the subscription", async () => {
    const { credits, streamOptions } = pool({
      creditStream: { error: noCredit },
      subscriptionStream: { message: streamAnswer() }
    });
    const controller = new AbortController();
    await credits.streamMessage({ ...streamRequest, signal: controller.signal, timeoutMs: 45_000 });
    expect(streamOptions[1]).toEqual({ signal: controller.signal, timeout: 45_000 });
  });
});
