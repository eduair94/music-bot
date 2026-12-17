import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueueRepeatMode } from "discord-player";

const permissions = vi.hoisted(() => ({
  config: { options: { voteSkip: { enabled: true, percentage: 50 } } },
  canUse: vi.fn(),
  djVerdict: vi.fn(),
  voteDenial: vi.fn(async () => null as string | null)
}));
vi.mock("../../utils/permissions", () => ({
  permissionConfigFor: async () => permissions.config,
  voteDenial: permissions.voteDenial,
  canUse: permissions.canUse,
  djVerdict: permissions.djVerdict,
  denialMessage: () => "🔒 limited to DJs",
  isRequesterOf: (track: any, id: string) => track?.requestedBy?.id === id
}));
const player = vi.hoisted(() => ({ queue: null as any }));
vi.mock("../../services/discordPlayer", () => ({
  DiscordPlayerService: { getInstance: () => ({ getQueue: () => player.queue }) }
}));
vi.mock("../../utils/actionLog", () => ({ logAction: vi.fn(async () => undefined) }));

import skip from "../../commands/skip";
import { castSkipVote, clearSkipVotes, countedVotes, voteInsteadOfSkip, votesNeeded } from "../../services/voteSkip";

const CHANNEL = "900000000000000000";

function channelWith(ids: string[]) {
  const members = new Map(ids.map((id) => [id, { id, user: { bot: false } }]));
  members.set("bot", { id: "bot", user: { bot: true } } as any);
  return {
    id: CHANNEL,
    members: { filter: (fn: (m: any) => boolean) => [...members.values()].filter(fn) }
  };
}

function memberOf(id: string) {
  return { id, user: { id, username: `user-${id}` }, guild: { id: "g1", members: { me: { voice: { channelId: CHANNEL } } } }, voice: { channelId: CHANNEL } } as any;
}

function queueWith(listeners: string[], track = { id: "t1", title: "Song", requestedBy: { id: "someone" } }) {
  return {
    deleted: false,
    currentTrack: track,
    channel: channelWith(listeners),
    repeatMode: QueueRepeatMode.OFF,
    setRepeatMode: vi.fn(function (this: any, mode: number) {
      this.repeatMode = mode;
    }),
    node: { skip: vi.fn(() => true) }
  };
}

function interactionFor(userId: string, force: boolean | null) {
  const reply = vi.fn(async (_: any) => undefined);
  const editReply = vi.fn(async (_: any) => undefined);
  return {
    interaction: {
      guildId: "g1",
      guild: { id: "g1" },
      user: { id: userId, username: `user-${userId}` },
      member: memberOf(userId),
      options: { getBoolean: () => force },
      reply,
      deferReply: vi.fn(async () => undefined),
      editReply
    } as any,
    reply,
    editReply
  };
}

beforeEach(() => {
  clearSkipVotes("g1");
  permissions.config.options.voteSkip = { enabled: true, percentage: 50 };
  permissions.canUse.mockReset();
  permissions.djVerdict.mockReset();
  permissions.voteDenial.mockReset().mockResolvedValue(null);
});

describe("vote counting", () => {
  it("needs the configured share of listeners, at least one vote", () => {
    expect(votesNeeded(4, 50)).toBe(2);
    expect(votesNeeded(3, 50)).toBe(2);
    expect(votesNeeded(1, 50)).toBe(1);
    expect(votesNeeded(0, 50)).toBe(1);
    expect(votesNeeded(5, 100)).toBe(5);
    expect(votesNeeded(5, 0)).toBe(1);
  });

  it("counts only voters still listening", () => {
    expect(countedVotes(new Set(["a", "b", "c"]), new Set(["a", "c", "d"]))).toBe(2);
  });
});

describe("castSkipVote", () => {
  it("skips once enough listeners agree, and not before", async () => {
    const queue = queueWith(["a", "b", "c", "d"]);
    expect(await castSkipVote(memberOf("a"), queue as any)).toEqual({ kind: "voted", current: 1, required: 2 });
    expect(await castSkipVote(memberOf("a"), queue as any)).toEqual({ kind: "already", current: 1, required: 2 });
    expect(queue.node.skip).not.toHaveBeenCalled();
    expect((await castSkipVote(memberOf("b"), queue as any)).kind).toBe("passed");
    expect(queue.node.skip).toHaveBeenCalledTimes(1);
  });

  it("starts a new ballot for the next song", async () => {
    const queue = queueWith(["a", "b", "c", "d"]);
    await castSkipVote(memberOf("a"), queue as any);
    queue.currentTrack = { id: "t2", title: "Next", requestedBy: { id: "x" } };
    expect(await castSkipVote(memberOf("b"), queue as any)).toEqual({ kind: "voted", current: 1, required: 2 });
  });

  it("refuses when vote-skip is off or the member is denied", async () => {
    permissions.config.options.voteSkip = { enabled: false, percentage: 50 };
    expect(await castSkipVote(memberOf("a"), queueWith(["a"]) as any)).toEqual({ kind: "off" });
    permissions.config.options.voteSkip = { enabled: true, percentage: 50 };
    permissions.voteDenial.mockResolvedValueOnce("🔒 denied");
    expect(await castSkipVote(memberOf("a"), queueWith(["a"]) as any)).toEqual({ kind: "denied", message: "🔒 denied" });
  });

  it("refuses someone outside the bot's channel", async () => {
    const outside = { ...memberOf("a"), voice: { channelId: "other" } };
    expect(await castSkipVote(outside, queueWith(["b"]) as any)).toEqual({ kind: "notListening" });
  });
});

describe("/skip", () => {
  it("skips at once for a member the skip rule allows", async () => {
    player.queue = queueWith(["a", "b", "c"]);
    permissions.canUse.mockResolvedValue({ ok: true });
    const { interaction, editReply } = interactionFor("a", null);
    await skip.execute(interaction);
    expect(player.queue.node.skip).toHaveBeenCalledTimes(1);
    expect(editReply.mock.calls[0][0].content).toContain("skipped the song");
  });

  it("turns a refusal into a vote when the server allows votes", async () => {
    player.queue = queueWith(["a", "b", "c", "d"]);
    permissions.canUse.mockResolvedValue({ ok: false });
    const { interaction, reply } = interactionFor("a", null);
    await skip.execute(interaction);
    expect(player.queue.node.skip).not.toHaveBeenCalled();
    expect(reply.mock.calls[0][0].embeds).toHaveLength(1);
  });

  it("answers the refusal privately when votes are off", async () => {
    permissions.config.options.voteSkip = { enabled: false, percentage: 50 };
    player.queue = queueWith(["a", "b"]);
    permissions.canUse.mockResolvedValue({ ok: false });
    const { interaction, reply } = interactionFor("a", null);
    await skip.execute(interaction);
    expect(reply.mock.calls[0][0].content).toBe("🔒 limited to DJs");
    expect(player.queue.node.skip).not.toHaveBeenCalled();
  });

  it("force: refused to a non-DJ, never turned into a vote", async () => {
    player.queue = queueWith(["a", "b", "c"]);
    permissions.djVerdict.mockResolvedValue({ ok: false });
    const { interaction, reply } = interactionFor("a", true);
    await skip.execute(interaction);
    expect(player.queue.node.skip).not.toHaveBeenCalled();
    expect(permissions.canUse).not.toHaveBeenCalled();
    expect(reply.mock.calls[0][0].content).toContain("force");
  });

  it("force: a DJ skips a looped song and the loop goes off, clearing the open vote", async () => {
    player.queue = queueWith(["a", "b", "c", "d"]);
    player.queue.repeatMode = QueueRepeatMode.TRACK;
    await castSkipVote(memberOf("b"), player.queue);
    permissions.djVerdict.mockResolvedValue({ ok: true });
    const { interaction, editReply } = interactionFor("a", true);
    await skip.execute(interaction);
    expect(player.queue.setRepeatMode).toHaveBeenCalledWith(QueueRepeatMode.OFF);
    expect(player.queue.node.skip).toHaveBeenCalledTimes(1);
    expect(editReply.mock.calls[0][0].content).toContain("loop");
    // The vote b opened is gone: c's vote starts a fresh count.
    expect(await castSkipVote(memberOf("c"), player.queue)).toEqual({ kind: "voted", current: 1, required: 2 });
  });
});

describe("voteInsteadOfSkip (/skip and the panel's ⏭)", () => {
  it("casts the vote and answers with the public count", async () => {
    const queue = queueWith(["a", "b", "c"]);
    const reply = await voteInsteadOfSkip(memberOf("a"), queue as any);
    expect(reply?.embeds).toHaveLength(1);
    expect(queue.node.skip).not.toHaveBeenCalled();
  });

  it("leaves the refusal standing when votes are off or the member is denied", async () => {
    permissions.config.options.voteSkip = { enabled: false, percentage: 50 };
    expect(await voteInsteadOfSkip(memberOf("a"), queueWith(["a", "b"]) as any)).toBeNull();
    permissions.config.options.voteSkip = { enabled: true, percentage: 50 };
    permissions.voteDenial.mockResolvedValueOnce("🚫 denied");
    expect(await voteInsteadOfSkip(memberOf("a"), queueWith(["a", "b"]) as any)).toBeNull();
  });

  it("gives no vote when nothing is playing", async () => {
    const queue = { ...queueWith(["a"]), currentTrack: null };
    expect(await voteInsteadOfSkip(memberOf("a"), queue as any)).toBeNull();
  });
});
