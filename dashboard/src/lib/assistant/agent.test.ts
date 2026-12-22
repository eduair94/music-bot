import { afterEach, describe, expect, it, vi } from "vitest";
import { REFUSAL_TEXT, runAgentTurn, type ApiMessage, type ModelTurn, type StreamModel } from "./agent";
import type { AgentLimits } from "./config";
import type { AssistantEvent } from "./sse";
import { toolResultContent } from "./tools/registry";
import type { ToolResult } from "./tools/types";
import type { ChatMessage } from "./validate";

const CONTEXT = "Page: /commands. Visitor: not signed in.";
const LIMITS: AgentLimits = { maxRounds: 5, maxToolCallsPerChat: 8, maxCallsPerRound: 4, deadlineMs: 45_000 };
const TOO_MANY = "Too many actions at once; ask again for the rest.";
const TIMEOUT_MESSAGE = "That took too long. Try a shorter request.";

interface ScriptStep {
  text?: string[];
  tools?: { id: string; name: string; input?: unknown }[];
  /** Defaults to `tool_use` when the step has tools, else `end_turn`. */
  stopReason?: string | null;
  /** Prepend a signed thinking block, as Haiku 5.5 returns with preserved thinking. */
  thinking?: boolean;
  /** Reject with this instead of answering. */
  throws?: unknown;
  /** Never answer; reject with `{ reason: "aborted" }` once the request signal aborts. */
  hang?: boolean;
  model?: string;
  usage?: Partial<Pick<ModelTurn, "inputTokens" | "outputTokens" | "cacheReadTokens" | "costUsd">>;
}

interface RecordedCall {
  messages: ApiMessage[];
  toolChoice: "auto" | "none";
  signal: AbortSignal;
}

type ScriptedModel = StreamModel & { calls: RecordedCall[]; turns: ModelTurn[] };

/** A `StreamModel` that records each request and plays one step per call. */
function script(steps: ScriptStep[]): ScriptedModel {
  const calls: RecordedCall[] = [];
  const turns: ModelTurn[] = [];
  const model = (async (req) => {
    calls.push({ messages: structuredClone(req.messages), toolChoice: req.toolChoice, signal: req.signal });
    const step = steps[calls.length - 1];
    if (!step) throw new Error(`script has no step ${calls.length}`);
    if (step.hang) {
      return new Promise<ModelTurn>((_, reject) => {
        req.signal.addEventListener("abort", () => reject({ reason: "aborted" }), { once: true });
      });
    }
    if (step.throws !== undefined) throw step.throws;
    for (const delta of step.text ?? []) req.onText(delta);
    const tools = step.tools ?? [];
    const content: Array<Record<string, any>> = [
      ...(step.thinking ? [{ type: "thinking", thinking: "", signature: `sig-${calls.length}` }] : []),
      ...(step.text?.length ? [{ type: "text", text: step.text.join("") }] : []),
      ...tools.map((t) => ({ type: "tool_use", id: t.id, name: t.name, input: t.input ?? {} })),
    ];
    const turn: ModelTurn = {
      content,
      stopReason: step.stopReason !== undefined ? step.stopReason : tools.length ? "tool_use" : "end_turn",
      model: step.model ?? "claude-haiku-5-5",
      inputTokens: 100,
      outputTokens: 20,
      cacheReadTokens: 50,
      costUsd: 0.001,
      ...step.usage,
    };
    turns.push(turn);
    return turn;
  }) as ScriptedModel;
  model.calls = calls;
  model.turns = turns;
  return model;
}

/** A promise with its resolver, for tools a test finishes by hand. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const ok = (summary = "done"): ToolResult => ({ ok: true, summary });

let events: AssistantEvent[] = [];

afterEach(() => {
  events = [];
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const texts = () => events.flatMap((e) => (e.type === "text" ? [e.delta] : []));
const ofType = <T extends AssistantEvent["type"]>(type: T) => events.filter((e): e is Extract<AssistantEvent, { type: T }> => e.type === type);

type RunOptions = {
  history?: ChatMessage[];
  runTool?: (name: string, input: unknown, signal: AbortSignal) => Promise<ToolResult>;
  signal?: AbortSignal;
  limits?: Partial<AgentLimits>;
};

function run(model: StreamModel, opts: RunOptions = {}) {
  return runAgentTurn({
    history: opts.history ?? [{ role: "user", content: "Hi" }],
    context: CONTEXT,
    model,
    runTool: opts.runTool ?? (async () => ok()),
    toolInfo: (name) => ({ kind: name === "navigate" ? "navigate" : "act", label: `Label ${name}` }),
    emit: (event) => events.push(event),
    signal: opts.signal ?? new AbortController().signal,
    limits: { ...LIMITS, ...opts.limits },
  });
}

describe("runAgentTurn", () => {
  it("sends a question's images before its text, and plain messages as before", async () => {
    const model = script([{ text: ["A cat."] }]);
    await run(model, {
      history: [
        { role: "user", content: "what is this?", images: [{ type: "image/jpeg", data: "/9j/AAAA" }] },
        { role: "assistant", content: "A dog." },
        { role: "user", content: "sure?" },
      ],
    });
    expect(model.calls[0].messages.slice(0, 3)).toEqual([
      { role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: "/9j/AAAA" } }, { type: "text", text: "what is this?" }] },
      { role: "assistant", content: "A dog." },
      { role: "user", content: "sure?" },
    ]);
  });

  it("streams a text-only answer", async () => {
    const model = script([{ text: ["Ho", "la"] }]);
    const r = await run(model);
    expect(texts()).toEqual(["Ho", "la"]);
    expect(r).toMatchObject({ finishReason: "end", rounds: 1, tools: [], model: "claude-haiku-5-5" });
    expect(r.errorCode).toBeUndefined();
    expect(model.calls).toHaveLength(1);
    expect(model.calls[0].toolChoice).toBe("auto");
    expect(model.calls[0].messages).toEqual([
      { role: "user", content: "Hi" },
      { role: "system", content: CONTEXT },
    ]);
    expect(model.calls[0].messages.at(-1)).toEqual({ role: "system", content: CONTEXT });
    expect(ofType("tool_call")).toEqual([]);
    expect(ofType("error")).toEqual([]);
  });

  it("sends the history as plain text turns and drops blank ones", async () => {
    const model = script([{ text: ["Sure"] }]);
    await run(model, {
      history: [
        { role: "user", content: "Play something" },
        { role: "assistant", content: "  \n " },
        { role: "user", content: "Hello?" },
        { role: "assistant", content: "Hi there" },
        { role: "user", content: "Skip" },
      ],
    });
    expect(model.calls[0].messages).toEqual([
      { role: "user", content: "Play something" },
      { role: "user", content: "Hello?" },
      { role: "assistant", content: "Hi there" },
      { role: "user", content: "Skip" },
      { role: "system", content: CONTEXT },
    ]);
  });

  it("runs a round's tools in parallel and answers every tool_use in order", async () => {
    const model = script([
      { tools: [{ id: "t1", name: "player", input: { command: "skip" } }, { id: "t2", name: "get_player", input: { guildId: "1" } }] },
      { text: ["Skipped."] },
    ]);
    const started: string[] = [];
    const finished: string[] = [];
    const gates = { t1: deferred<ToolResult>(), t2: deferred<ToolResult>() };
    const inputs: unknown[] = [];
    const signals: AbortSignal[] = [];
    const runTool = vi.fn(async (name: string, input: unknown, signal: AbortSignal) => {
      const id = name === "player" ? "t1" : "t2";
      started.push(id);
      inputs.push(input);
      signals.push(signal);
      const result = await gates[id].promise;
      finished.push(id);
      return result;
    });

    const turn = run(model, { runTool });
    await vi.waitFor(() => expect(started).toEqual(["t1", "t2"]));
    expect(finished).toEqual([]); // both started before either finished
    gates.t2.resolve(ok("Now playing: Song"));
    await vi.waitFor(() => expect(finished).toEqual(["t2"]));
    gates.t1.resolve(ok("Skipped"));
    const r = await turn;

    expect(inputs).toEqual([{ command: "skip" }, { guildId: "1" }]);
    expect(signals.every((s) => s instanceof AbortSignal && !s.aborted)).toBe(true);
    expect(model.calls).toHaveLength(2);
    const second = model.calls[1].messages;
    expect(second.slice(0, 2)).toEqual([
      { role: "user", content: "Hi" },
      { role: "system", content: CONTEXT },
    ]);
    expect(second[2]).toEqual({ role: "assistant", content: model.turns[0].content });
    const results = (second.at(-1) as { role: string; content: any[] });
    expect(results.role).toBe("user");
    expect(second).toHaveLength(4);
    expect(results.content.map((b: any) => b.tool_use_id)).toEqual(["t1", "t2"]);
    expect(results.content).toEqual([
      { type: "tool_result", tool_use_id: "t1", content: toolResultContent(ok("Skipped")), is_error: false },
      { type: "tool_result", tool_use_id: "t2", content: toolResultContent(ok("Now playing: Song")), is_error: false },
    ]);

    // Chips: each call announced before it ran, each result as it finished.
    expect(events.filter((e) => e.type === "tool_call" || e.type === "tool_result")).toEqual([
      { type: "tool_call", id: "t1", name: "player", label: "Label player" },
      { type: "tool_call", id: "t2", name: "get_player", label: "Label get_player" },
      { type: "tool_result", id: "t2", ok: true, summary: "Now playing: Song" },
      { type: "tool_result", id: "t1", ok: true, summary: "Skipped" },
    ]);
    expect(texts()).toEqual(["Skipped."]);
    expect(r.finishReason).toBe("end");
    expect(r.rounds).toBe(2);
    expect(r.tools.map(({ name, kind, ok }) => ({ name, kind, ok }))).toEqual([
      { name: "get_player", kind: "act", ok: true },
      { name: "player", kind: "act", ok: true },
    ]);
    for (const log of r.tools) {
      expect(log.ms).toBeGreaterThanOrEqual(0);
      expect(log.error).toBeUndefined();
    }
  });

  it("appends the assistant turn verbatim, thinking blocks included", async () => {
    const model = script([
      { thinking: true, text: ["Let me check."], tools: [{ id: "t1", name: "get_player" }] },
      { thinking: true, tools: [{ id: "t2", name: "player", input: { command: "pause" } }] },
      { text: ["Paused."] },
    ]);
    await run(model);
    const third = model.calls[2].messages;
    expect(third[2]).toEqual({ role: "assistant", content: model.turns[0].content });
    expect(third[4]).toEqual({ role: "assistant", content: model.turns[1].content });
    expect((third[2] as any).content.map((b: any) => b.type)).toEqual(["thinking", "text", "tool_use"]);
    expect((third[2] as any).content[0]).toEqual({ type: "thinking", thinking: "", signature: "sig-1" });
    expect(third.map((m) => m.role)).toEqual(["user", "system", "assistant", "user", "assistant", "user"]);
  });

  it("still answers when a tool fails", async () => {
    const failed: ToolResult = { ok: false, error: "failed", summary: "Something went wrong." };
    const model = script([{ tools: [{ id: "t1", name: "player" }] }, { text: ["Sorry, ", "that failed."] }]);
    const r = await run(model, { runTool: async () => failed });

    const results = (model.calls[1].messages.at(-1) as any).content;
    expect(results).toEqual([{ type: "tool_result", tool_use_id: "t1", content: toolResultContent(failed), is_error: true }]);
    expect(ofType("tool_result")).toEqual([{ type: "tool_result", id: "t1", ok: false, summary: "Something went wrong." }]);
    expect(texts()).toEqual(["Sorry, ", "that failed."]);
    expect(r.finishReason).toBe("end");
    expect(r.tools).toEqual([{ name: "player", kind: "act", ok: false, ms: expect.any(Number), error: "failed" }]);
  });

  it("flags a tool that needs sign-in, so the chip is not shown as failed (final review O)", async () => {
    const signIn: ToolResult = { ok: false, error: "sign_in_required", summary: "The visitor is not signed in; a sign-in prompt was shown." };
    const model = script([{ tools: [{ id: "t1", name: "player" }] }, { text: ["Sign in first."] }]);
    await run(model, { runTool: async () => signIn });
    expect(ofType("tool_result")).toEqual([{ type: "tool_result", id: "t1", ok: false, summary: signIn.summary, signIn: true }]);
  });

  it("answers a tool that throws as a failed tool", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const model = script([{ tools: [{ id: "t1", name: "player" }] }, { text: ["Hmm."] }]);
    const r = await run(model, {
      runTool: async () => {
        throw new Error("boom");
      },
    });
    const results = (model.calls[1].messages.at(-1) as any).content;
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ type: "tool_result", tool_use_id: "t1", is_error: true });
    expect(JSON.parse(results[0].content)).toMatchObject({ ok: false, error: "failed" });
    expect(ofType("tool_result")).toEqual([{ type: "tool_result", id: "t1", ok: false, summary: "Something went wrong." }]);
    expect(r.finishReason).toBe("end");
    expect(r.tools[0]).toMatchObject({ name: "player", ok: false, error: "failed" });
  });

  it("answers extra calls in a round with an error instead of running them", async () => {
    const ids = ["t1", "t2", "t3", "t4", "t5"];
    const model = script([{ tools: ids.map((id) => ({ id, name: "player", input: { id } })) }, { text: ["Did four."] }]);
    const runTool = vi.fn(async () => ok());
    const r = await run(model, { runTool, limits: { maxCallsPerRound: 4 } });

    expect(runTool).toHaveBeenCalledTimes(4);
    expect(runTool.mock.calls.map((c: unknown[]) => c[1])).toEqual([{ id: "t1" }, { id: "t2" }, { id: "t3" }, { id: "t4" }]);
    const results = (model.calls[1].messages.at(-1) as any).content;
    expect(results.map((b: any) => b.tool_use_id)).toEqual(ids);
    expect(results.map((b: any) => b.is_error)).toEqual([false, false, false, false, true]);
    expect(results[4].content).toBe(toolResultContent({ ok: false, summary: TOO_MANY }));
    expect(JSON.parse(results[4].content).summary).toBe(TOO_MANY);
    expect(ofType("tool_call").map((e) => e.id)).toEqual(["t1", "t2", "t3", "t4"]);
    expect(ofType("tool_result").map((e) => e.id).sort()).toEqual(["t1", "t2", "t3", "t4"]);
    expect(r.tools).toHaveLength(4);
    expect(r.finishReason).toBe("end");
  });

  it("forces a final text turn when the rounds run out", async () => {
    const model = script([
      { tools: [{ id: "t1", name: "get_player" }] },
      { tools: [{ id: "t2", name: "get_player" }] },
      { text: ["Here is what I found."] },
    ]);
    const r = await run(model, { limits: { maxRounds: 3 } });
    expect(model.calls.map((c) => c.toolChoice)).toEqual(["auto", "auto", "none"]);
    expect(r.finishReason).toBe("budget");
    expect(r.rounds).toBe(3);
    expect(texts()).toEqual(["Here is what I found."]);
    // The forced call still sees every result of the round before it.
    const last = model.calls[2].messages.at(-1) as any;
    expect(last.content.map((b: any) => b.tool_use_id)).toEqual(["t2"]);
  });

  it("forces a final text turn when the tool budget runs out", async () => {
    const model = script([{ tools: [{ id: "t1", name: "player" }, { id: "t2", name: "player" }] }, { text: ["Done both."] }]);
    const runTool = vi.fn(async () => ok());
    const r = await run(model, { runTool, limits: { maxToolCallsPerChat: 2 } });
    expect(model.calls.map((c) => c.toolChoice)).toEqual(["auto", "none"]);
    expect(runTool).toHaveBeenCalledTimes(2);
    expect(r.finishReason).toBe("budget");
  });

  it("caps the tools run per turn across rounds", async () => {
    const model = script([
      { tools: [{ id: "t1", name: "player" }, { id: "t2", name: "player" }] },
      { tools: [{ id: "t3", name: "player" }, { id: "t4", name: "player" }] },
      { text: ["Three of four."] },
    ]);
    const runTool = vi.fn(async () => ok());
    const r = await run(model, { runTool, limits: { maxToolCallsPerChat: 3 } });
    expect(runTool).toHaveBeenCalledTimes(3);
    const round2 = (model.calls[2].messages.at(-1) as any).content;
    expect(round2.map((b: any) => [b.tool_use_id, b.is_error])).toEqual([
      ["t3", false],
      ["t4", true],
    ]);
    expect(JSON.parse(round2[1].content).summary).toBe(TOO_MANY);
    expect(model.calls.map((c) => c.toolChoice)).toEqual(["auto", "auto", "none"]);
    expect(r.finishReason).toBe("budget");
    expect(r.tools).toHaveLength(3);
  });

  it("times out after the deadline", async () => {
    vi.useFakeTimers();
    const model = script([{ text: ["Thinking"], tools: [{ id: "t1", name: "get_player" }] }, { hang: true }]);
    const turn = run(model);
    await vi.advanceTimersByTimeAsync(44_999);
    expect(ofType("error")).toEqual([]);
    expect(model.calls[1].signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const r = await turn;
    expect(model.calls[1].signal.aborted).toBe(true);
    expect(ofType("error")).toEqual([{ type: "error", code: "timeout", message: TIMEOUT_MESSAGE }]);
    expect(events.at(-1)).toEqual({ type: "error", code: "timeout", message: TIMEOUT_MESSAGE });
    expect(r).toMatchObject({ finishReason: "timeout", errorCode: "timeout", rounds: 2 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("times out on a tool that ignores the signal, and the late result stays out", async () => {
    vi.useFakeTimers();
    const gate = deferred<ToolResult>();
    let toolSignal: AbortSignal | null = null;
    const model = script([{ tools: [{ id: "t1", name: "player" }] }, { text: ["never"] }]);
    const turn = run(model, {
      runTool: async (_name, _input, signal) => {
        toolSignal = signal;
        return gate.promise;
      },
    });
    await vi.advanceTimersByTimeAsync(45_000);
    const r = await turn;
    expect(toolSignal!.aborted).toBe(true);
    expect(r).toMatchObject({ finishReason: "timeout", errorCode: "timeout", rounds: 1, tools: [] });
    expect(model.calls).toHaveLength(1);

    const before = events.length;
    gate.resolve(ok("Skipped"));
    await vi.advanceTimersByTimeAsync(10);
    expect(events).toHaveLength(before);
    expect(ofType("tool_result")).toEqual([]);
    expect(r.tools).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears its deadline timer when the turn ends normally", async () => {
    vi.useFakeTimers();
    const model = script([{ tools: [{ id: "t1", name: "get_player" }] }, { text: ["ok"] }]);
    const r = await run(model);
    expect(r.finishReason).toBe("end");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops without new work when the client leaves", async () => {
    const client = new AbortController();
    const gate = deferred<ToolResult>();
    let toolSignal: AbortSignal | null = null;
    const runTool = vi.fn(async (_name: string, _input: unknown, signal: AbortSignal) => {
      toolSignal = signal;
      client.abort();
      return gate.promise;
    });
    const model = script([{ tools: [{ id: "t1", name: "player" }, { id: "t2", name: "player" }] }, { text: ["never"] }]);
    const r = await run(model, { runTool, signal: client.signal, limits: { maxCallsPerRound: 4 } });

    expect(model.calls).toHaveLength(1);
    expect(runTool).toHaveBeenCalledTimes(1); // the abort lands while the first tool starts; the second never runs
    expect(toolSignal!.aborted).toBe(true);
    expect(r.finishReason).toBe("aborted");
    expect(r.errorCode).toBeUndefined();
    expect(ofType("error")).toEqual([]);

    gate.resolve(ok());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(ofType("tool_result")).toEqual([]);
  });

  it("stops the model stream when the client leaves mid-answer", async () => {
    const client = new AbortController();
    const model = script([{ hang: true }]);
    const turn = run(model, { signal: client.signal });
    await vi.waitFor(() => expect(model.calls).toHaveLength(1));
    client.abort();
    const r = await turn;
    expect(model.calls[0].signal.aborted).toBe(true);
    expect(r).toMatchObject({ finishReason: "aborted", rounds: 1 });
    expect(ofType("error")).toEqual([]);
  });

  it("drops text a model sends after the turn ended", async () => {
    let late: ((delta: string) => void) | null = null;
    const model: StreamModel = async (req) => {
      late = req.onText;
      req.onText("Done.");
      return { content: [{ type: "text", text: "Done." }], stopReason: "end_turn", model: "m", inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, costUsd: 0 };
    };
    const r = await run(model);
    expect(r.finishReason).toBe("end");
    late!(" and more");
    expect(texts()).toEqual(["Done."]);
  });

  it("makes no model call when the client already left", async () => {
    const client = new AbortController();
    client.abort();
    const model = script([{ text: ["never"] }]);
    const r = await run(model, { signal: client.signal });
    expect(model.calls).toHaveLength(0);
    expect(r).toMatchObject({ finishReason: "aborted", rounds: 0 });
    expect(events).toEqual([]);
  });

  it("replies politely to a refusal", async () => {
    const model = script([{ stopReason: "refusal" }]);
    const r = await run(model);
    expect(texts()).toEqual([REFUSAL_TEXT]);
    expect(REFUSAL_TEXT).toBe("Sorry, I can't help with that one.");
    expect(r.finishReason).toBe("refusal");
    expect(r.errorCode).toBeUndefined();
  });

  it("adds nothing to a refusal that already streamed text", async () => {
    const model = script([{ text: ["I won't"], stopReason: "refusal" }]);
    const r = await run(model);
    expect(texts()).toEqual(["I won't"]);
    expect(r.finishReason).toBe("refusal");
  });

  it("does not run the tools of a truncated turn", async () => {
    const model = script([{ text: ["Let me"], tools: [{ id: "t1", name: "player" }], stopReason: "max_tokens" }]);
    const runTool = vi.fn(async () => ok());
    const r = await run(model, { runTool });
    expect(runTool).not.toHaveBeenCalled();
    expect(model.calls).toHaveLength(1);
    expect(ofType("tool_call")).toEqual([]);
    expect(r.finishReason).toBe("max_tokens");
  });

  it("reports a pool with no usable key as unavailable", async () => {
    const model = script([{ throws: { reason: "unavailable" } }]);
    const r = await run(model);
    const errors = ofType("error");
    expect(errors).toHaveLength(1);
    expect(errors[0].code).toBe("unavailable");
    expect(errors[0].message.length).toBeGreaterThan(0);
    expect(r).toMatchObject({ finishReason: "error", errorCode: "unavailable", rounds: 1 });
  });

  it.each([
    ["unconfigured", "unavailable"],
    ["error", "upstream"],
    ["refused", "upstream"],
    ["invalid", "upstream"],
    ["truncated", "upstream"],
  ] as const)("maps a model failure %s to %s", async (reason, code) => {
    const model = script([{ throws: { reason } }]);
    const r = await run(model);
    expect(ofType("error").map((e) => e.code)).toEqual([code]);
    expect(r).toMatchObject({ finishReason: "error", errorCode: code });
  });

  it("maps an unexpected model exception to upstream", async () => {
    const model = script([{ throws: new Error("socket hang up") }]);
    const r = await run(model);
    expect(ofType("error").map((e) => e.code)).toEqual(["upstream"]);
    expect(r).toMatchObject({ finishReason: "error", errorCode: "upstream" });
  });

  it("treats a model that reports an abort as aborted, without an error event", async () => {
    const model = script([{ throws: { reason: "aborted" } }]);
    const r = await run(model);
    expect(ofType("error")).toEqual([]);
    expect(r.finishReason).toBe("aborted");
    expect(r.errorCode).toBeUndefined();
  });

  it("keeps the first round's work when a later model call fails", async () => {
    const model = script([{ tools: [{ id: "t1", name: "player" }] }, { throws: { reason: "error" } }]);
    const r = await run(model);
    expect(ofType("tool_result").map((e) => e.id)).toEqual(["t1"]);
    expect(r).toMatchObject({ finishReason: "error", errorCode: "upstream", rounds: 2 });
    expect(r.tools).toHaveLength(1);
    expect(r.usage).toEqual({ inputTokens: 100, outputTokens: 20, cacheReadTokens: 50 });
  });

  it("sums usage and cost across calls and reports the last call's model", async () => {
    const model = script([
      { tools: [{ id: "t1", name: "get_player" }], model: "claude-haiku-5-5-a", usage: { inputTokens: 1000, outputTokens: 40, cacheReadTokens: 900, costUsd: 0.0002 } },
      { text: ["Done"], model: "claude-haiku-5-5-b", usage: { inputTokens: 1200, outputTokens: 60, cacheReadTokens: 1000, costUsd: 0.0003 } },
    ]);
    const r = await run(model);
    expect(r.usage).toEqual({ inputTokens: 2200, outputTokens: 100, cacheReadTokens: 1900 });
    expect(r.costUsd).toBeCloseTo(0.0005, 10);
    expect(r.model).toBe("claude-haiku-5-5-b");
  });
});
