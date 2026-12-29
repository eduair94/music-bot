import { MessageFlags, PermissionFlagsBits } from "discord.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACK_AFTER_MS, guardAck, takeAck, wasAutoAcked } from "../../utils/ackGuard";

const EPHEMERAL = MessageFlags.Ephemeral;
const LATENCY = 100;

/** A slash command as discord.js hands it over: `deferred` and `replied` turn true once Discord has taken the answer. */
function command({ name = "play", inVoice = true, mayEnter = true, full = false, age = 0, firstDeferFails = false } = {}) {
  const sent: string[] = [];
  const send = (what: string, then: () => void) =>
    vi.fn(async (options?: any) => {
      await new Promise((resolve) => setTimeout(resolve, LATENCY));
      sent.push(`${what}${options?.ephemeral || Number(options?.flags ?? 0) & EPHEMERAL ? " (private)" : ""}${options?.content ? `: ${options.content}` : ""}`);
      then();
    });
  const interaction: any = {
    commandName: name,
    createdTimestamp: Date.now() - age,
    inCachedGuild: () => true,
    guild: { members: { me: { id: "bot" } } },
    member: { voice: { channel: inVoice ? { id: "vc1", userLimit: full ? 1 : 0, members: new Map([["u1", {}]]), permissionsFor: () => ({ has: (flag: unknown) => mayEnter && !(full && flag === PermissionFlagsBits.MoveMembers) }) } : null } },
    deferred: false,
    replied: false,
    deferReply: send("defer", () => (interaction.deferred = true)),
    reply: send("reply", () => (interaction.replied = true)),
    editReply: send("edit", () => (interaction.replied = true)),
    followUp: send("followUp", () => (interaction.replied = true)),
    deleteReply: send("delete", () => undefined)
  };
  if (firstDeferFails) interaction.deferReply.mockRejectedValueOnce(new Error("socket hang up"));
  guardAck(interaction);
  return { interaction, sent };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("a command that asks for music", () => {
  it("answers for itself when it is quick, and the guard stays out of it", async () => {
    const { interaction, sent } = command();

    void interaction.deferReply();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(sent).toEqual(["defer"]);
    expect(wasAutoAcked(interaction)).toBe(false);
    expect(takeAck(interaction)).toEqual({ ackMs: LATENCY, ackSentMs: 0, autoAck: undefined });
  });

  it("is answered for when a lookup hangs, well inside Discord's 3 seconds", async () => {
    const { interaction, sent } = command();

    await vi.advanceTimersByTimeAsync(ACK_AFTER_MS + LATENCY);
    expect(sent).toEqual(["defer"]);

    // The lookup comes back at 5 s: what the command does next works as if it had been in time.
    await vi.advanceTimersByTimeAsync(3_400);
    void interaction.deferReply().then(() => interaction.editReply({ content: "Now playing" }));
    await vi.advanceTimersByTimeAsync(LATENCY);

    expect(sent).toEqual(["defer", "edit: Now playing"]);
    expect(takeAck(interaction)).toEqual({ ackMs: ACK_AFTER_MS + LATENCY, ackSentMs: ACK_AFTER_MS, autoAck: true });
  });

  it("counts the time the command took to arrive", async () => {
    const { sent } = command({ age: 1_400 });
    await vi.advanceTimersByTimeAsync(100 + LATENCY);
    expect(sent).toEqual(["defer"]);
  });

  it("never waits longer because this machine's clock is behind Discord's", async () => {
    const { sent } = command({ age: -60_000 });
    await vi.advanceTimersByTimeAsync(ACK_AFTER_MS + LATENCY);
    expect(sent).toEqual(["defer"]);
  });

  it("answers once when the command and the guard answer at the same moment", async () => {
    const { interaction, sent } = command();

    await vi.advanceTimersByTimeAsync(ACK_AFTER_MS + 10); // the guard's answer is on its way
    void interaction.reply({ content: "Radio on" });
    await vi.advanceTimersByTimeAsync(1_000);

    expect(sent).toEqual(["defer", "edit: Radio on"]);
  });

  it.each([
    ["outside voice", { inVoice: false }],
    ["in a channel the bot can't enter", { mayEnter: false }],
    ["in a full channel", { full: true }]
  ])("keeps the notice for a member %s private", async (_where, options) => {
    const { interaction, sent } = command(options);
    await vi.advanceTimersByTimeAsync(ACK_AFTER_MS + LATENCY);
    void interaction.reply({ content: "Join a voice channel", flags: EPHEMERAL });
    await vi.advanceTimersByTimeAsync(LATENCY);
    expect(sent).toEqual(["defer (private)", "edit: Join a voice channel"]);
  });

  it.each([
    ["reply", { flags: EPHEMERAL }],
    ["reply", { ephemeral: true }], // as /play_file refuses a file
    ["followUp", { flags: EPHEMERAL }]
  ] as const)("sends a private refusal (%s %o) in private, and takes the public answer away", async (method, how) => {
    const { interaction, sent } = command();
    await vi.advanceTimersByTimeAsync(2_000);

    void interaction[method]({ content: "Not allowed here", ...how });
    await vi.advanceTimersByTimeAsync(1_000);

    expect(sent).toEqual(["defer", "delete", "followUp (private): Not allowed here"]);
  });

  it("leaves what is said after the first answer alone", async () => {
    const { interaction, sent } = command();
    await vi.advanceTimersByTimeAsync(2_000);

    void interaction.editReply({ content: "Playing" }).then(() => interaction.followUp({ content: "Radio on" }));
    await vi.advanceTimersByTimeAsync(1_000);

    expect(sent).toEqual(["defer", "edit: Playing", "followUp: Radio on"]);
  });

  it("lets the command try by itself when the guard's answer fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { interaction, sent } = command({ firstDeferFails: true });
    await vi.advanceTimersByTimeAsync(ACK_AFTER_MS + LATENCY);
    expect(sent).toEqual([]);

    void interaction.deferReply();
    await vi.advanceTimersByTimeAsync(LATENCY);

    expect(sent).toEqual(["defer"]);
    expect(takeAck(interaction)).toEqual({ ackMs: ACK_AFTER_MS + 2 * LATENCY, ackSentMs: ACK_AFTER_MS + LATENCY, autoAck: undefined });
  });
});

describe("/playlists", () => {
  it("is answered for in public, also for a member outside voice", async () => {
    const { interaction, sent } = command({ name: "playlists", inVoice: false });

    // 2026-12-29: the database took 9 s, and Discord had given up on the command at 3 s.
    await vi.advanceTimersByTimeAsync(9_000);
    void interaction.deferReply().then(() => interaction.editReply({ content: "Imported 20 songs" }));
    await vi.advanceTimersByTimeAsync(1_000);

    expect(sent).toEqual(["defer", "edit: Imported 20 songs"]);
  });

  it("says a refusal in private when it comes late", async () => {
    const { interaction, sent } = command({ name: "playlists" });
    await vi.advanceTimersByTimeAsync(9_000);
    void interaction.reply({ content: "No playlist called x", flags: EPHEMERAL });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sent).toEqual(["defer", "delete", "followUp (private): No playlist called x"]);
  });
});

describe("every other command", () => {
  it("is never answered for", async () => {
    const { interaction, sent } = command({ name: "settings" });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent).toEqual([]);
    expect(takeAck(interaction)).toEqual({ ackMs: undefined, ackSentMs: undefined, autoAck: undefined });
  });

  it.each(["reply", "deferReply"] as const)("is timed to its first answer (%s), which goes out as it was", async (method) => {
    const { interaction, sent } = command({ name: "settings" });
    await vi.advanceTimersByTimeAsync(2_400);
    void interaction[method]({ content: "Settings", flags: EPHEMERAL });
    await vi.advanceTimersByTimeAsync(LATENCY);
    expect(sent).toEqual([method === "reply" ? "reply (private): Settings" : "defer (private): Settings"]);
    expect(takeAck(interaction)).toEqual({ ackMs: 2_400 + LATENCY, ackSentMs: 2_400, autoAck: undefined });
  });

  it("still tells the command that its answer failed", async () => {
    const { interaction } = command({ name: "settings", firstDeferFails: true });
    await expect(interaction.deferReply()).rejects.toThrow("socket hang up");
  });
});
