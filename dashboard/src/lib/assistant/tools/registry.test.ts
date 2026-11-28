import { afterEach, describe, expect, it, vi } from "vitest";
import { CHANGELOG } from "../../../../../shared/changelog";
import { commandPageSlugs } from "../../../data/commandDocs";
import { MAX_TOKEN_CHARS } from "../confirm-token";
import { accessErrorResult, deniedResult, invalid } from "./errors";
import { fakeCtx, fakeDeps, fakeStats, TEST_USER_ID } from "./fake-deps";
import { latestRelease } from "./knowledge";
import { getTool, runResolvedTool, runTool, TOOLS, toolDefinitions, toolResultContent } from "./registry";
import type { AssistantTool, ToolResult } from "./types";

const MINE = "333333333333333333";
const OTHER = "444444444444444444";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** A tool with the defaults a test usually wants; override what the test is about. */
function makeTool(overrides: Partial<AssistantTool> = {}): AssistantTool {
  return {
    name: "test_tool",
    kind: "read",
    auth: "anyone",
    label: "Testing",
    description: "A tool for tests.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    parse: (input) => ({ ok: true, value: input }),
    execute: vi.fn(async () => ({ ok: true, summary: "done" })),
    ...overrides,
  };
}

describe("tool definitions", () => {
  it("ships strict-safe schemas in a stable order", () => {
    const defs = toolDefinitions();
    expect(defs.map((d) => d.name)).toEqual([...defs.map((d) => d.name)].sort());
    expect(new Set(defs.map((d) => d.name)).size).toBe(defs.length);
    const walk = (s: any): void => {
      for (const banned of ["minimum", "maximum", "minLength", "maxLength", "pattern", "format"]) expect(s).not.toHaveProperty(banned);
      if (s.type === "object") {
        expect(s.additionalProperties).toBe(false);
        Object.values(s.properties ?? {}).forEach(walk);
      }
      if (s.items) walk(s.items);
    };
    defs.forEach((d) => {
      expect(d.strict).toBe(true);
      walk(d.input_schema);
    });
  });

  it("stays inside the API's limits for strict tools (the whole list goes out on every turn)", () => {
    // platform.claude.com/docs/en/build-with-claude/structured-outputs, "Schema complexity limits":
    // totals across every strict schema in one request, nested properties included. Over them, every chat is a 400.
    let optional = 0;
    let unions = 0;
    const count = (s: any): void => {
      if (Array.isArray(s.type) || s.anyOf) unions++;
      if (s.type === "object") {
        const required: string[] = s.required ?? [];
        for (const key of required) expect(Object.keys(s.properties ?? {})).toContain(key);
        for (const [key, child] of Object.entries(s.properties ?? {})) {
          if (!required.includes(key)) optional++;
          count(child);
        }
      }
      if (s.items) count(s.items);
    };
    const defs = toolDefinitions();
    defs.forEach((d) => count(d.input_schema));
    expect(defs.filter((d) => d.strict).length).toBeLessThanOrEqual(20);
    expect(optional).toBeLessThanOrEqual(24);
    expect(unions).toBeLessThanOrEqual(16);
  });

  it("registers the knowledge and navigation tools and finds them by name", () => {
    expect(TOOLS.map((t) => t.name)).toEqual(expect.arrayContaining(["get_bot_status", "navigate", "search_commands"]));
    expect(getTool("navigate")?.kind).toBe("navigate");
    expect(getTool("search_commands")?.kind).toBe("knowledge");
    expect(getTool("rm_rf")).toBeUndefined();
    for (const t of TOOLS) expect(t.description.length).toBeGreaterThan(20);
  });
});

describe("knowledge tools", () => {
  it("answers knowledge questions anonymously", async () => {
    const r = await runTool("search_commands", { query: "skip" }, fakeCtx({ user: null }), fakeDeps());
    expect(r.ok).toBe(true);
    const names = (r.data as { commands: { name: string }[] }).commands.map((c) => c.name);
    expect(names).toContain("/skip");
    expect(names.length).toBeLessThanOrEqual(8);
  });

  it("says so when no command matches, and rejects an unusable query", async () => {
    const none = await runTool("search_commands", { query: "zzzqqqxxx" }, fakeCtx(), fakeDeps());
    expect(none).toMatchObject({ ok: true, data: { commands: [] } });
    for (const input of [{ query: "   " }, { query: 5 }, {}, null, "skip", { query: "a".repeat(101) }]) {
      expect(await runTool("search_commands", input, fakeCtx(), fakeDeps())).toMatchObject({ ok: false, error: "invalid" });
    }
  });

  it("reports live status from the public stats and the newest release", async () => {
    const r = await runTool("get_bot_status", {}, fakeCtx({ user: null }), fakeDeps({ publicStats: async () => fakeStats() }));
    const release = latestRelease(CHANGELOG);
    expect(r.ok).toBe(true);
    expect(r.data).toEqual({
      servers: 23,
      voiceChannelsLive: 2,
      playersOnline: 3,
      playersTotal: 4,
      uptime: "3d 4h",
      version: release.version,
      date: release.date,
    });
    expect(r.summary).toContain("23 servers");
    expect(r.summary).toContain(release.version);
  });

  it("calls the live number voice channels, as the site does (final review K)", async () => {
    const r = await runTool("get_bot_status", {}, fakeCtx(), fakeDeps({ publicStats: async () => fakeStats() }));
    expect(r.summary).toContain("2 voice channels live");
    expect(r.summary).not.toMatch(/songs? playing/);
    const one = await runTool("get_bot_status", {}, fakeCtx(), fakeDeps({ publicStats: async () => fakeStats({ playingNow: 1 }) }));
    expect(one.summary).toContain("1 voice channel live");
    expect(getTool("get_bot_status")!.description).not.toMatch(/songs are playing/);
  });

  it("reports no uptime when the primary player has never started, and fails without stats", async () => {
    const stats = fakeStats();
    stats.players = stats.players.map((p) => (p.instance === 1 ? { ...p, startedAt: null, state: "offline" as const } : p));
    const r = await runTool("get_bot_status", undefined, fakeCtx(), fakeDeps({ publicStats: async () => stats }));
    expect(r.ok).toBe(true);
    expect(r.data).toMatchObject({ uptime: null });
    // A stale primary still carries its last start time, but has no uptime to claim.
    const stale = fakeStats();
    stale.players = stale.players.map((p) => (p.instance === 1 ? { ...p, state: "stale" as const } : p));
    expect((await runTool("get_bot_status", {}, fakeCtx(), fakeDeps({ publicStats: async () => stale }))).data).toMatchObject({ uptime: null });
    expect(await runTool("get_bot_status", {}, fakeCtx(), fakeDeps({ publicStats: async () => null }))).toMatchObject({
      ok: false,
      error: "failed",
    });
  });

  it("picks the newest release whatever the order of the changelog", () => {
    const entry = (version: string) => ({ version, date: "2026-01-01", title: version, items: [] });
    const list = [entry("3.9.0"), entry("3.10.0"), entry("3.2.1")];
    expect(latestRelease(list).version).toBe("3.10.0");
    expect(latestRelease([...list].reverse()).version).toBe("3.10.0");
    expect(latestRelease(CHANGELOG)).toBe(latestRelease([...CHANGELOG].reverse()));
  });
});

describe("navigate", () => {
  it("navigates anonymous visitors to public pages and asks them to sign in for the rest", async () => {
    const ctx = fakeCtx({ user: null });
    expect((await runTool("navigate", { path: "/commands" }, ctx, fakeDeps())).ok).toBe(true);
    expect(ctx.events).toContainEqual({ type: "navigate", path: "/commands" });
    expect(await runTool("navigate", { path: "/dashboard" }, ctx, fakeDeps())).toMatchObject({ ok: false, error: "sign_in_required" });
    expect(ctx.events.some((e) => e.type === "signin")).toBe(true);
    expect(ctx.events.filter((e) => e.type === "navigate")).toHaveLength(1);
  });

  it("refuses guild pages for servers the member is not in, and owner-only pages", async () => {
    const deps = fakeDeps({ listServers: async () => [{ id: MINE, name: "Lounge", hasBypass: true, canManage: false }] });
    expect(await runTool("navigate", { path: `/servers/${OTHER}/settings` }, fakeCtx(), deps)).toMatchObject({ ok: false, error: "not_allowed" });
    expect(await runTool("navigate", { path: "/admin" }, fakeCtx(), deps)).toMatchObject({ ok: false, error: "not_allowed" });
    expect((await runTool("navigate", { path: `/servers/${MINE}/settings/` }, fakeCtx(), deps)).ok).toBe(true);
  });

  it("emits the normalized path, never the raw input", async () => {
    const deps = fakeDeps({ listServers: async () => [{ id: MINE, name: "Lounge", hasBypass: true, canManage: true }] });
    const ctx = fakeCtx();
    await runTool("navigate", { path: `  /servers/${MINE}/settings/  ` }, ctx, deps);
    expect(ctx.events).toEqual([{ type: "navigate", path: `/servers/${MINE}/settings` }]);
  });

  it("only opens command pages that exist, and refuses anything off-site", async () => {
    const slug = Object.values(commandPageSlugs)[0];
    const ctx = fakeCtx({ user: null });
    expect((await runTool("navigate", { path: `/commands/${slug}` }, ctx, fakeDeps())).ok).toBe(true);
    for (const path of ["/commands/not-a-command", "https://evil.example/x", "//evil.example", "/commands/../admin", "/servers/abc/settings", "/commands?x=1"]) {
      expect(await runTool("navigate", { path }, ctx, fakeDeps())).toMatchObject({ ok: false, error: "not_allowed" });
    }
    expect(ctx.events.filter((e) => e.type === "navigate")).toEqual([{ type: "navigate", path: `/commands/${slug}` }]);
  });

  it("does not look up servers for pages that are not guild pages", async () => {
    const deps = fakeDeps();
    await runTool("navigate", { path: "/servers" }, fakeCtx(), deps);
    expect(deps.listServers).not.toHaveBeenCalled();
  });

  it("rejects a path that is not a string", async () => {
    for (const input of [{}, { path: 5 }, { path: null }, null, "/commands", { path: "/" + "a".repeat(300) }]) {
      expect(await runTool("navigate", input, fakeCtx(), fakeDeps())).toMatchObject({ ok: false, error: "invalid" });
    }
  });
});

describe("error mapping", () => {
  it("points a missing Bypass to the site's /invite page, never Discord's invite URL (final review J)", () => {
    const manager = accessErrorResult({ status: 404, message: "x", details: { code: "bot_missing", canManage: true, inviteUrl: "https://discord.com/oauth2/x" } });
    expect(manager).toEqual({
      ok: false,
      error: "not_in_server",
      summary: "Bypass is not in this server",
      data: { canManage: true, hint: "The visitor manages this server and can add Bypass from /invite." },
    });
    const member = accessErrorResult({ status: 404, message: "x", details: { code: "bot_missing", canManage: false, inviteUrl: null } });
    expect(member).toMatchObject({ data: { canManage: false, hint: "Only someone who manages this server can add Bypass (from /invite)." } });
    const unknown = accessErrorResult({ status: 404, message: "x", details: { code: "bot_missing" } });
    expect(unknown).toMatchObject({ data: { hint: "Someone who manages this server can add Bypass from /invite." } });
    expect(Object.keys(unknown.data as object)).toEqual(["hint"]);
    for (const result of [manager, member, unknown]) expect(JSON.stringify(result)).not.toMatch(/discord\.com|inviteUrl/);
  });

  it("maps access errors to plain reasons", () => {
    expect(accessErrorResult({ status: 403, message: "x" })).toMatchObject({ error: "not_in_server", summary: "You are not a member of this server" });
    expect(accessErrorResult({ status: 401, message: "x" })).toMatchObject({ error: "sign_in_required" });
    expect(accessErrorResult({ status: 404, message: "Unknown server" })).toMatchObject({ ok: false, error: "not_found" });
    expect(accessErrorResult({ status: 503, message: "Could not reach Discord, try again in a moment" })).toMatchObject({
      ok: false,
      error: "failed",
      summary: "Could not reach Discord, try again in a moment",
    });
  });

  it("rethrows what it does not know", () => {
    expect(() => accessErrorResult({ status: 500, message: "boom" })).toThrow();
    expect(() => accessErrorResult(new Error("boom"))).toThrow("boom");
    expect(() => accessErrorResult("nope")).toThrow();
    expect(() => accessErrorResult(null)).toThrow();
  });

  it("builds denied and invalid results", () => {
    expect(deniedResult("DJs only")).toEqual({ ok: false, error: "not_allowed", summary: "Not allowed: DJs only" });
    expect(invalid("bad")).toEqual({ ok: false, error: "invalid", summary: "bad" });
  });
});

describe("runTool", () => {
  it("refuses unknown tools and survives a throwing tool", async () => {
    expect(await runTool("rm_rf", {}, fakeCtx(), fakeDeps())).toMatchObject({ ok: false, error: "invalid" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const deps = fakeDeps({
      publicStats: async () => {
        throw new Error("boom");
      },
    });
    expect(await runTool("get_bot_status", {}, fakeCtx(), deps)).toEqual({ ok: false, error: "failed", summary: "Something went wrong." });
    expect(warn).toHaveBeenCalledWith("[assistant] tool get_bot_status failed:", "boom");
  });
});

describe("runResolvedTool", () => {
  it("asks anonymous visitors to sign in before parsing or running a session tool", async () => {
    const tool = makeTool({ auth: "session", parse: vi.fn((input) => ({ ok: true as const, value: input })) });
    const ctx = fakeCtx({ user: null });
    const r = await runResolvedTool(tool, {}, ctx, fakeDeps());
    expect(r).toMatchObject({ ok: false, error: "sign_in_required" });
    expect(ctx.events).toEqual([{ type: "signin", reason: expect.any(String) }]);
    expect(tool.parse).not.toHaveBeenCalled();
    expect(tool.execute).not.toHaveBeenCalled();
  });

  it("runs a session tool for a signed-in member with the parsed value", async () => {
    const execute = vi.fn(async (input: { n: number }): Promise<ToolResult> => ({ ok: true, summary: `n=${input.n}` }));
    const tool = makeTool({ auth: "session", parse: () => ({ ok: true, value: { n: 7 } }), execute });
    const ctx = fakeCtx();
    const deps = fakeDeps();
    expect(await runResolvedTool(tool, { n: "7" }, ctx, deps)).toEqual({ ok: true, summary: "n=7" });
    expect(execute).toHaveBeenCalledWith({ n: 7 }, expect.objectContaining({ user: ctx.user, currentGuildId: null }), deps);
  });

  it("turns a parse failure into invalid and never executes", async () => {
    const tool = makeTool({ parse: () => ({ ok: false, error: "n must be a number" }) });
    expect(await runResolvedTool(tool, {}, fakeCtx(), fakeDeps())).toEqual({ ok: false, error: "invalid", summary: "n must be a number" });
    expect(tool.execute).not.toHaveBeenCalled();
  });

  it("contains a parse that throws and never logs the input", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const tool = makeTool({
      parse: () => {
        throw new Error("parser exploded");
      },
    });
    expect(await runResolvedTool(tool, { secret: "hunter2" }, fakeCtx(), fakeDeps())).toMatchObject({ ok: false, error: "failed" });
    expect(JSON.stringify(warn.mock.calls)).not.toContain("hunter2");
  });

  it("times out after 8 seconds by default and ignores what the tool does afterwards", async () => {
    vi.useFakeTimers();
    let finish: (r: ToolResult) => void = () => {};
    const tool = makeTool({
      execute: (_input, ctx) =>
        new Promise<ToolResult>((resolve) => {
          finish = (r) => {
            ctx.emit({ type: "navigate", path: "/commands" });
            resolve(r);
          };
        }),
    });
    const ctx = fakeCtx();
    const pending = runResolvedTool(tool, {}, ctx, fakeDeps());
    await vi.advanceTimersByTimeAsync(7_999);
    let settled = false;
    void pending.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toEqual({ ok: false, error: "timeout", summary: "That took too long; it may still happen." });
    finish({ ok: true, summary: "late" });
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.events).toEqual([]);
  });

  it("uses the tool's own timeout for this input", async () => {
    vi.useFakeTimers();
    const tool = makeTool({
      timeoutMs: (input: { slow: boolean }) => (input.slow ? 20_000 : 8_000),
      execute: () => new Promise<ToolResult>((resolve) => setTimeout(() => resolve({ ok: true, summary: "slow done" }), 15_000)),
    });
    const slow = runResolvedTool(tool, { slow: true }, fakeCtx(), fakeDeps());
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await slow).toEqual({ ok: true, summary: "slow done" });
    const fast = runResolvedTool(tool, { slow: false }, fakeCtx(), fakeDeps());
    await vi.advanceTimersByTimeAsync(8_000);
    expect(await fast).toMatchObject({ ok: false, error: "timeout" });
  });

  it("does not leave a timer behind or an unhandled rejection after a late failure", async () => {
    vi.useFakeTimers();
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const tool = makeTool({
      execute: () => new Promise<ToolResult>((_resolve, reject) => setTimeout(() => reject(new Error("late")), 9_000)),
    });
    const pending = runResolvedTool(tool, {}, fakeCtx(), fakeDeps());
    await vi.advanceTimersByTimeAsync(8_000);
    expect(await pending).toMatchObject({ error: "timeout" });
    await vi.advanceTimersByTimeAsync(2_000);
    await vi.advanceTimersByTimeAsync(0);
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  describe("confirm flow", () => {
    const confirmTool = (overrides: Partial<AssistantTool> = {}) =>
      makeTool({
        name: "change_thing",
        kind: "confirm",
        auth: "session",
        parse: (input) => ({ ok: true, value: input }),
        prepare: async (input) => ({ card: { title: "Change the thing", lines: ["from 1", "to 2"] }, args: input }),
        ...overrides,
      });

    it("signs the arguments, emits a Confirm card and does not execute", async () => {
      const tool = confirmTool();
      const ctx = fakeCtx();
      const deps = fakeDeps();
      const r = await runResolvedTool(tool, { to: 2 }, ctx, deps);
      expect(r).toEqual({ ok: true, status: "awaiting_confirmation", summary: "Change the thing" });
      expect(deps.signConfirm).toHaveBeenCalledWith({ userId: TEST_USER_ID, tool: "change_thing", args: { to: 2 } });
      expect(ctx.events).toEqual([
        { type: "confirm", id: "jti-1", title: "Change the thing", lines: ["from 1", "to 2"], token: "token-1", expiresAt: expect.any(Number) },
      ]);
      expect(tool.execute).not.toHaveBeenCalled();
    });

    it("signs what prepare returned, not what the model sent", async () => {
      const tool = confirmTool({
        prepare: async () => ({ card: { title: "t", lines: [] }, args: { to: 2, normalized: true } }),
      });
      const deps = fakeDeps();
      await runResolvedTool(tool, { to: "2" }, fakeCtx(), deps);
      expect(deps.signConfirm).toHaveBeenCalledWith(expect.objectContaining({ args: { to: 2, normalized: true } }));
    });

    it("returns a result from prepare as is, with no card", async () => {
      const denied = deniedResult("DJs only");
      const tool = confirmTool({ prepare: async () => denied });
      const ctx = fakeCtx();
      const deps = fakeDeps();
      expect(await runResolvedTool(tool, {}, ctx, deps)).toBe(denied);
      expect(ctx.events).toEqual([]);
      expect(deps.signConfirm).not.toHaveBeenCalled();
    });

    it("never executes a confirm tool that has no prepare", async () => {
      const tool = confirmTool({ prepare: undefined });
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      expect(await runResolvedTool(tool, {}, fakeCtx(), fakeDeps())).toMatchObject({ ok: false, error: "failed" });
      expect(tool.execute).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalled();
    });

    it("honours needsConfirm per input: act tools may ask only for some inputs", async () => {
      const tool = makeTool({
        kind: "act",
        auth: "session",
        parse: (input) => ({ ok: true, value: input as { risky: boolean } }),
        needsConfirm: (input: { risky: boolean }) => input.risky,
        prepare: async (input) => ({ card: { title: "Are you sure?", lines: [] }, args: input }),
      });
      const ctx = fakeCtx();
      expect(await runResolvedTool(tool, { risky: true }, ctx, fakeDeps())).toMatchObject({ status: "awaiting_confirmation" });
      expect(await runResolvedTool(tool, { risky: false }, ctx, fakeDeps())).toEqual({ ok: true, summary: "done" });
      expect(tool.execute).toHaveBeenCalledTimes(1);
    });

    it("runs execute for a confirm-kind tool whose needsConfirm says no", async () => {
      const tool = confirmTool({ needsConfirm: () => false });
      expect(await runResolvedTool(tool, {}, fakeCtx(), fakeDeps())).toEqual({ ok: true, summary: "done" });
    });

    it("refuses a token the confirm endpoint would reject as too long", async () => {
      const tool = confirmTool();
      const ctx = fakeCtx();
      const deps = fakeDeps({
        signConfirm: () => ({ token: "x".repeat(MAX_TOKEN_CHARS + 1), jti: "j", expiresAt: Date.now() + 1000 }),
      });
      const r = await runResolvedTool(tool, {}, ctx, deps);
      expect(r).toEqual({
        ok: false,
        error: "invalid",
        summary: "That change is too big to confirm here; use the dashboard page instead.",
      });
      expect(ctx.events).toEqual([]);
    });

    it("accepts a token exactly at the limit", async () => {
      const ctx = fakeCtx();
      const deps = fakeDeps({ signConfirm: () => ({ token: "x".repeat(MAX_TOKEN_CHARS), jti: "j", expiresAt: 1 }) });
      expect(await runResolvedTool(confirmTool(), {}, ctx, deps)).toMatchObject({ status: "awaiting_confirmation" });
      expect(ctx.events).toHaveLength(1);
    });

    it("cannot sign for an anonymous visitor", async () => {
      const tool = confirmTool({ auth: "anyone" });
      const ctx = fakeCtx({ user: null });
      const deps = fakeDeps();
      expect(await runResolvedTool(tool, {}, ctx, deps)).toMatchObject({ ok: false, error: "sign_in_required" });
      expect(deps.signConfirm).not.toHaveBeenCalled();
      expect(ctx.events.map((e) => e.type)).toEqual(["signin"]);
    });
  });
});

describe("toolResultContent", () => {
  it("serializes ok, status, error, summary and data in that order and omits what is absent", () => {
    expect(toolResultContent({ ok: true, summary: "Done" })).toBe('{"ok":true,"summary":"Done"}');
    expect(toolResultContent({ ok: true, status: "awaiting_confirmation", summary: "Ask", data: { a: 1 } })).toBe(
      '{"ok":true,"status":"awaiting_confirmation","summary":"Ask","data":{"a":1}}',
    );
    expect(JSON.parse(toolResultContent(deniedResult("no")))).toEqual({ ok: false, error: "not_allowed", summary: "Not allowed: no" });
  });

  it("returns a result that fits unchanged, with no truncated flag", () => {
    const result: ToolResult = { ok: true, summary: "Many", data: { rows: Array.from({ length: 20 }, (_, i) => ({ i })) } };
    const content = toolResultContent(result);
    expect(content).toBe(JSON.stringify(result));
    expect(JSON.parse(content)).not.toHaveProperty("truncated");
  });

  it("keeps an over-long result valid JSON within 4000 characters, summary intact, data shortened", () => {
    const content = toolResultContent({ ok: true, status: "awaiting_confirmation", summary: "Many", data: { text: "a".repeat(10_000) } });
    expect(content.length).toBeLessThanOrEqual(4000);
    expect(content.length).toBeGreaterThan(3900);
    const parsed = JSON.parse(content);
    expect(parsed).toMatchObject({ ok: true, status: "awaiting_confirmation", summary: "Many", truncated: true });
    expect(typeof parsed.data).toBe("string");
    expect(parsed.data.startsWith('{"text":"aaa')).toBe(true);
    expect(Object.keys(parsed)).toEqual(["ok", "status", "summary", "data", "truncated"]);
  });

  it("stays valid when the cut text needs escaping", () => {
    const quoted = Array.from({ length: 300 }, (_, i) => ({ title: `Song "${i}" \\ remix`, url: "https://example.com/watch?v=abc" }));
    for (const data of [quoted, "\u0001".repeat(5000), "\n".repeat(5000)]) {
      const content = toolResultContent({ ok: false, error: "failed", summary: "Queue", data });
      expect(content.length).toBeLessThanOrEqual(4000);
      expect(JSON.parse(content)).toMatchObject({ ok: false, error: "failed", summary: "Queue", truncated: true });
    }
  });

  it("cuts the summary only when it alone exceeds the budget, and then drops data", () => {
    const summary = "s".repeat(9000);
    const content = toolResultContent({ ok: false, error: "invalid", summary, data: { a: 1 } });
    expect(content.length).toBeLessThanOrEqual(4000);
    const parsed = JSON.parse(content);
    expect(parsed).toMatchObject({ ok: false, error: "invalid", truncated: true });
    expect(parsed).not.toHaveProperty("data");
    expect(summary.startsWith(parsed.summary)).toBe(true);
    expect(parsed.summary.length).toBeGreaterThan(3900);
  });

  it("does not throw on circular or BigInt data and drops it", () => {
    const circular: Record<string, unknown> = { name: "loop" };
    circular.self = circular;
    for (const data of [circular, { n: BigInt(10) }]) {
      const content = toolResultContent({ ok: true, summary: "Result", data });
      expect(JSON.parse(content)).toEqual({ ok: true, summary: "Result", truncated: true });
    }
  });

  it("never cuts a surrogate pair in half", () => {
    const content = toolResultContent({ ok: true, summary: "x", data: "😀".repeat(3000) });
    expect(content.length).toBeLessThanOrEqual(4000);
    const parsed = JSON.parse(content);
    expect(parsed.truncated).toBe(true);
    const last = parsed.data.charCodeAt(parsed.data.length - 1);
    expect(last >= 0xd800 && last <= 0xdbff).toBe(false);
    expect(parsed.data.length % 2).toBe(0);
  });
});
