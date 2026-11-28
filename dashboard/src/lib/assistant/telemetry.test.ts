import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { AgentResult } from "./agent";
import { buildTurnLog, redactMessage, trackTargetGuild, userHash } from "./telemetry";
import { fakeCtx, fakeDeps } from "./tools/fake-deps";
import { runTool } from "./tools/registry";

const ID = "123456789012345678";

describe("userHash", () => {
  it("is the first 16 hex chars of HMAC-SHA256(secret, discord id)", () => {
    expect(userHash(ID, "s")).toBe(createHmac("sha256", "s").update(ID).digest("hex").slice(0, 16));
    expect(userHash(ID, "s")).toMatch(/^[0-9a-f]{16}$/);
    expect(userHash(ID, "other")).not.toBe(userHash(ID, "s"));
    expect(userHash("999999999999999999", "s")).not.toBe(userHash(ID, "s"));
  });
});

describe("redactMessage", () => {
  it("replaces emails and runs of 8 or more digits", () => {
    expect(redactMessage("mail me at a@b.co, card 4111111111111111")).toBe("mail me at [email], card [number]");
    expect(redactMessage("first.last+tag@mail.example.org.")).toBe("[email].");
    expect(redactMessage(`my id is ${ID}`)).toBe("my id is [number]");
    expect(redactMessage("card 4111 1111 1111 1111 or 4111-1111-1111-1111")).toBe("card [number] or [number]");
  });

  it("keeps short numbers and ordinary text", () => {
    expect(redactMessage("set volume to 80 on 2 servers, 1234567 plays")).toBe("set volume to 80 on 2 servers, 1234567 plays");
    expect(redactMessage("a @ b")).toBe("a @ b");
  });

  it("is at most 500 characters, redacting before it cuts so no partial number leaks", () => {
    expect(redactMessage("x".repeat(600))).toHaveLength(500);
    const text = `${"x".repeat(495)}12345678901234`;
    expect(redactMessage(text)).toBe(`${"x".repeat(495)}[numb`);
  });

  it("never leaves half a surrogate pair at the cut", () => {
    const out = redactMessage(`${"x".repeat(499)}😀😀`);
    expect(out).toBe("x".repeat(499));
  });
});

describe("buildTurnLog", () => {
  it("never logs message text unless asked, and redacts it when asked", () => {
    const base = { result: null, error: "timeout" as const, path: "/", guildId: null, user: { id: ID }, secret: "s", lastUserMessage: "mail me at a@b.co, card 4111111111111111" };
    expect(buildTurnLog({ ...base, logMessages: false })).not.toHaveProperty("message");
    expect(buildTurnLog({ ...base, logMessages: true }).message).toBe("mail me at [email], card [number]");
    expect(buildTurnLog({ ...base, logMessages: false }).userHash).toBe(userHash(ID, "s"));
    expect(JSON.stringify(buildTurnLog({ ...base, logMessages: false }))).not.toContain(ID);
    expect(JSON.stringify(buildTurnLog({ ...base, logMessages: false }))).not.toContain("a@b.co");
  });

  it("copies the agent's outcome: tools, rounds, model, usage, cost and finish reason", () => {
    const result: AgentResult = {
      finishReason: "end",
      rounds: 2,
      tools: [
        { name: "get_player", kind: "read", ok: true, ms: 120 },
        { name: "player", kind: "act", ok: false, ms: 40, error: "not_allowed" },
      ],
      model: "claude-haiku-5-5",
      usage: { inputTokens: 5000, outputTokens: 300, cacheReadTokens: 4000 },
      costUsd: 0.00065,
    };
    const now = new Date("2026-11-28T12:00:00Z");
    expect(
      buildTurnLog({ result, error: null, path: "/servers/222222222222222222/player", guildId: "222222222222222222", user: { id: ID }, secret: "s", lastUserMessage: "skip", logMessages: false, now }),
    ).toEqual({
      ts: now,
      signedIn: true,
      userHash: userHash(ID, "s"),
      path: "/servers/222222222222222222/player",
      guildId: "222222222222222222",
      tools: result.tools,
      rounds: 2,
      model: "claude-haiku-5-5",
      usage: { inputTokens: 5000, outputTokens: 300, cacheReadTokens: 4000 },
      costUsd: 0.00065,
      finishReason: "end",
      error: null,
    });
  });

  it("takes the error code from the agent when the turn failed inside it", () => {
    const result: AgentResult = {
      finishReason: "error",
      rounds: 1,
      tools: [],
      model: "",
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 },
      costUsd: 0,
      errorCode: "unavailable",
    };
    expect(buildTurnLog({ result, error: null, path: "/", guildId: null, user: null, secret: "s", lastUserMessage: "hi", logMessages: false })).toMatchObject({
      finishReason: "error",
      error: "unavailable",
    });
  });

  it("logs an anonymous turn with no hash, and a turn that never reached the agent", () => {
    const log = buildTurnLog({ result: null, error: "upstream", path: "/commands", guildId: null, user: null, secret: "s", lastUserMessage: "hi", logMessages: false });
    expect(log).toMatchObject({
      signedIn: false,
      userHash: null,
      path: "/commands",
      guildId: null,
      tools: [],
      rounds: 0,
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 },
      costUsd: 0,
      finishReason: "error",
      error: "upstream",
    });
    expect(log.ts).toBeInstanceOf(Date);
    expect(buildTurnLog({ result: null, error: "aborted", path: "/", guildId: null, user: null, secret: "s", lastUserMessage: "", logMessages: false }).finishReason).toBe("aborted");
    expect(buildTurnLog({ result: null, error: "timeout", path: "/", guildId: null, user: null, secret: "s", lastUserMessage: "", logMessages: false }).finishReason).toBe("timeout");
  });
});

describe("trackTargetGuild (final review D)", () => {
  const G1 = "222222222222222222";
  const G2 = "333333333333333333";

  it("records the server of the first guild-scoped tool call, and nothing when no tool targeted one", async () => {
    const idle = trackTargetGuild(fakeDeps());
    expect(idle.targetGuildId()).toBeNull();

    const base = fakeDeps();
    const tracked = trackTargetGuild(base);
    // A guild tool on the page's server, then another on a second server: the first one is the turn's server.
    await runTool("get_player", { guildId: "" }, fakeCtx({ currentGuildId: G1 }), tracked.deps);
    await runTool("get_player", { guildId: G2 }, fakeCtx({ currentGuildId: G1 }), tracked.deps);
    expect(tracked.targetGuildId()).toBe(G1);
    expect(base.resolveAccess).toHaveBeenCalledTimes(2);
  });

  it("does not count tools that never touch a server, nor the page's server on its own", async () => {
    const tracked = trackTargetGuild(fakeDeps());
    await runTool("search_commands", { query: "skip" }, fakeCtx({ currentGuildId: G1 }), tracked.deps);
    await runTool("list_my_servers", {}, fakeCtx({ currentGuildId: G1 }), tracked.deps);
    expect(tracked.targetGuildId()).toBeNull();
  });

  it("counts a server even when access to it is refused, and passes the refusal on", async () => {
    const tracked = trackTargetGuild(fakeDeps({ resolveAccess: async () => Promise.reject({ status: 403, message: "x" }) }));
    expect(await runTool("get_settings", { guildId: G2 }, fakeCtx(), tracked.deps)).toMatchObject({ ok: false, error: "not_in_server" });
    expect(tracked.targetGuildId()).toBe(G2);
  });
});
