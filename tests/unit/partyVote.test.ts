import { Collection } from "discord.js";
import { EventEmitter } from "events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../utils/guildLocale", () => ({ localeForGuild: async () => "en", localeForInteraction: async () => "en" }));
vi.mock("../../utils/serverRules", () => ({ serverRuleMessage: vi.fn(async () => null), isCommandDisabled: vi.fn(async () => false) }));
vi.mock("../../utils/permissions", async (original) => ({
  ...(await original<typeof import("../../utils/permissions")>()),
  canUse: vi.fn(async () => ({ ok: true })),
  voteDenial: vi.fn(async () => null)
}));
vi.mock("../../services/expiringPosts", () => ({ scheduleDelete: vi.fn(async () => undefined) }));
vi.mock("../../utils/playFlow", async (original) => ({
  ...(await original<typeof import("../../utils/playFlow")>()),
  findSongFor: vi.fn()
}));
vi.mock("../../services/autoplay", async (original) => ({
  ...(await original<typeof import("../../services/autoplay")>()),
  findRelatedTracks: vi.fn(async () => []),
  ensureAutoplayNext: vi.fn(async () => null)
}));

import { ensureAutoplayNext, findRelatedTracks } from "../../services/autoplay";
import { DiscordPlayerService, PlayError } from "../../services/discordPlayer";
import { scheduleDelete } from "../../services/expiringPosts";
import { GuildSettingsService } from "../../services/guildSettings";
import {
  attachPartyVotes,
  closeAllRounds,
  endPartyRound,
  openRound,
  voteFromBus,
  voteFromInteraction,
  voteBar
} from "../../services/partyVote";
import { autoplayMakesWay, isAutoplayPick } from "../../utils/queueOrder";
import { CLOSE_BEFORE_END_MS } from "../../services/partyVoteLogic";
import { PlayerPanelService } from "../../services/playerPanel";
import { getComponentHandler } from "../../structs/componentRouter";
import { voteDenial } from "../../utils/permissions";
import { findSongFor } from "../../utils/playFlow";

// ------------------------------------------------------------------ fakes

const events = new EventEmitter();
vi.spyOn(DiscordPlayerService.getInstance(), "getPlayer").mockReturnValue({ events } as never);
const getQueue = vi.spyOn(DiscordPlayerService.getInstance(), "getQueue");
const settings: Record<string, unknown> = {};
vi.spyOn(GuildSettingsService.getInstance(), "getSettings").mockImplementation(async () => settings as never);
const panel = PlayerPanelService.getInstance();
vi.spyOn(panel, "idle").mockResolvedValue(undefined);
vi.spyOn(panel, "refresh").mockImplementation(() => undefined);
const posted: any[] = [];
const textChannel = {
  id: "text-1",
  send: vi.fn(async (payload: unknown) => {
    const message = fakeMessage(payload);
    posted.push(message);
    return message;
  })
};
const channelFor = vi.spyOn(panel, "channelFor").mockResolvedValue(textChannel as never);
attachPartyVotes();

let ids = 0;
function song(title: string, durationMS = 200_000, extra: Record<string, unknown> = {}): any {
  return {
    id: `t${++ids}`,
    title,
    author: `${title} artist`,
    url: `https://www.youtube.com/watch?v=${String(ids).padStart(11, "x")}`,
    durationMS,
    requestedBy: { id: "someone", bot: false },
    metadata: null,
    setMetadata: vi.fn(function (this: any, value: unknown) {
      this.metadata = value;
    }),
    ...extra
  };
}

function fakeMessage(payload: unknown): any {
  const message: any = {
    id: `m${++ids}`,
    channelId: "text-1",
    url: "https://discord.com/channels/g1/text-1/m",
    payloads: [payload],
    edit: vi.fn(async (next: unknown) => {
      message.payloads.push(next);
      return message;
    })
  };
  return message;
}

/** A session in voice-1 with `listeners` people, playing `current` at `positionMs`, `queued` after it. */
function fakeQueue({ current = song("Playing"), queued = [song("Next A"), song("Next B"), song("Next C")], listeners = ["u1", "u2"], positionMs = 10_000 } = {}): any {
  const list = [...queued];
  const queue: any = {
    guild: { id: "g1", name: "Server" },
    channel: { id: "voice-1", members: new Collection(listeners.map((id) => [id, { id, user: { id, bot: false } }])) },
    metadata: { channel: textChannel },
    deleted: false,
    currentTrack: current,
    paused: false,
    repeatMode: 0,
    setRepeatMode: vi.fn((mode: number) => {
      queue.repeatMode = mode;
    }),
    position: positionMs,
    tracks: {
      toArray: () => list,
      get size() {
        return list.length;
      }
    },
    history: { tracks: { toArray: () => [] } },
    node: {
      getTimestamp: () => ({ current: { value: queue.position } }),
      isPaused: () => queue.paused,
      isPlaying: () => Boolean(queue.currentTrack),
      isIdle: () => !queue.currentTrack,
      play: vi.fn(async () => {
        queue.currentTrack = list.shift() ?? null;
      }),
      // As the player does: the queue empties and reports itself empty.
      stop: vi.fn(() => {
        list.length = 0;
        queue.currentTrack = null;
        events.emit("emptyQueue", queue);
      })
    },
    moveTrack: vi.fn((from: number, to: number) => {
      const [track] = list.splice(from, 1);
      list.splice(to, 0, track);
    }),
    insertTrack: vi.fn((track: unknown, at: number) => list.splice(at, 0, track)),
    list
  };
  getQueue.mockReturnValue(queue);
  return queue;
}

function member(id = "u1", channelId: string | null = "voice-1"): any {
  return { id, user: { id, bot: false }, voice: { channelId } };
}

/** `/party vote` (or the panel button) from `who`. */
function command(who = member()): any {
  const reply = fakeMessage(null);
  const interaction: any = {
    guildId: "g1",
    member: who,
    user: who.user,
    deferred: false,
    replied: false,
    deferReply: vi.fn(async () => {
      interaction.deferred = true;
    }),
    editReply: vi.fn(async (payload: unknown) => {
      reply.payloads.push(payload);
      return reply;
    }),
    reply: vi.fn(async () => {
      interaction.replied = true;
    }),
    followUp: vi.fn(async () => undefined),
    deleteReply: vi.fn(async () => undefined),
    card: reply
  };
  return interaction;
}

/** A press on ballot button `n` by `who`. */
async function press(round: { id: string }, n: number, who = member()): Promise<any> {
  const interaction: any = {
    isButton: () => true,
    inCachedGuild: () => true,
    guildId: "g1",
    member: who,
    user: who.user,
    reply: vi.fn(async () => undefined),
    update: vi.fn(async () => undefined),
    followUp: vi.fn(async () => undefined)
  };
  const found = getComponentHandler(`party:${round.id}:${n}`)!;
  await found.handler(interaction, found.args);
  return interaction;
}

/** Every text in a Components V2 payload. */
function textOf(payload: any): string {
  const json = payload.components[0].toJSON();
  const texts: string[] = [];
  const walk = (node: any) => {
    if (typeof node?.content === "string") texts.push(node.content);
    for (const child of node?.components ?? []) walk(child);
  };
  walk(json);
  return texts.join("\n");
}

function buttonsOf(payload: any): string[] {
  const json = payload.components[0].toJSON();
  return json.components.filter((c: any) => c.type === 1).flatMap((row: any) => row.components.map((b: any) => b.custom_id));
}

const lastPayload = (message: any) => message.payloads[message.payloads.length - 1];

async function open(queue: any, who = member()): Promise<any> {
  const interaction = command(who);
  await voteFromInteraction(interaction, queue, null, "command");
  const round = openRound("g1");
  expect(round).not.toBeNull();
  return { interaction, round };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  for (const key of Object.keys(settings)) delete settings[key];
  posted.length = 0;
  vi.mocked(findRelatedTracks).mockReset().mockResolvedValue([]);
  vi.mocked(ensureAutoplayNext).mockReset().mockResolvedValue(null);
  vi.mocked(findSongFor).mockReset();
  vi.mocked(voteDenial).mockReset().mockResolvedValue(null);
  vi.mocked(scheduleDelete).mockClear();
  channelFor.mockResolvedValue(textChannel as never);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(async () => {
  await closeAllRounds();
  vi.useRealTimers();
});

// ------------------------------------------------------------------ tests

describe("opening a vote", () => {
  it("puts the next three queued songs on a public ballot, one button each", async () => {
    const queue = fakeQueue();
    const { interaction, round } = await open(queue);

    expect(interaction.deferReply).toHaveBeenCalledWith({});
    const card = lastPayload(interaction.card);
    expect(textOf(card)).toContain("Vote the next song");
    expect(textOf(card)).toContain("Next A");
    expect(textOf(card)).toContain("Next C");
    expect(buttonsOf(card)).toEqual([`party:${round.id}:0`, `party:${round.id}:1`, `party:${round.id}:2`]);
  });

  it("tops a short queue up with songs related to the one playing", async () => {
    const related = [song("Related 1"), song("Related 2")];
    vi.mocked(findRelatedTracks).mockResolvedValue(related);
    const queue = fakeQueue({ queued: [song("Only next")] });

    const { round } = await open(queue);

    expect(findRelatedTracks).toHaveBeenCalledWith(queue, queue.currentTrack, 3);
    expect(round.candidates.map((c: any) => c.track.title)).toEqual(["Only next", "Related 1", "Related 2"]);
  });

  it("refuses privately when there is nothing to choose from", async () => {
    const queue = fakeQueue({ queued: [] });
    const interaction = command();

    await voteFromInteraction(interaction, queue, null, "command");

    expect(openRound("g1")).toBeNull();
    // The public "thinking…" goes; the answer is private.
    expect(interaction.deleteReply).toHaveBeenCalled();
    expect(interaction.followUp).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("Not enough songs"), flags: 64 }));
  });

  it("is only for listeners in the bot's voice channel", async () => {
    const queue = fakeQueue();
    const interaction = command(member("u3", "elsewhere"));

    await voteFromInteraction(interaction, queue, null, "command");

    expect(openRound("g1")).toBeNull();
    expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("<#voice-1>"), flags: 64 }));
  });

  it("refuses when the song is almost over", async () => {
    const queue = fakeQueue({ current: song("Ending", 60_000), positionMs: 30_000 });
    const interaction = command();

    await voteFromInteraction(interaction, queue, null, "command");

    expect(openRound("g1")).toBeNull();
    expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("almost over") }));
  });

  it("keeps a vote on a live stream open for the server's live time, two minutes when unset", async () => {
    const { round } = await open(fakeQueue({ current: song("Radio", 0), positionMs: 600_000 }));
    expect(round.closesAt - Date.now()).toBe(120_000);
    await closeAllRounds();

    settings.partyLiveSeconds = 45;
    const { round: shorter } = await open(fakeQueue({ current: song("Radio", 0) }));
    expect(shorter.closesAt - Date.now()).toBe(45_000);
  });

  it("closes 20 s before the end of the song as it is when the ballot goes up, not when it was asked for", async () => {
    const queue = fakeQueue({ queued: [song("Only next")] });
    // The related-songs lookup takes 5 s, while the song plays on.
    vi.mocked(findRelatedTracks).mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(() => {
            queue.position += 5_000;
            resolve([song("Related 1")]);
          }, 5_000)
        )
    );
    const asking = voteFromInteraction(command(), queue, null, "command");
    await vi.advanceTimersByTimeAsync(5_000);
    await asking;

    const round = openRound("g1")!;
    expect(round.closesAt - Date.now()).toBe(queue.currentTrack.durationMS - queue.position - CLOSE_BEFORE_END_MS);
  });

  it("says so when the song ended while the ballot was put together", async () => {
    const queue = fakeQueue();
    vi.mocked(findSongFor).mockImplementation(async () => {
      queue.currentTrack = null;
      return song("Wanted");
    });
    const interaction = command();

    await voteFromInteraction(interaction, queue, "wanted", "command");

    expect(openRound("g1")).toBeNull();
    expect(interaction.followUp).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("song ended"), flags: 64 }));
  });

  it("does not open on the next song when the one it was asked on was skipped meanwhile", async () => {
    const queue = fakeQueue();
    const next = song("Skipped to");
    vi.mocked(findSongFor).mockImplementation(async () => {
      queue.currentTrack = next;
      return song("Wanted");
    });
    const interaction = command();

    await voteFromInteraction(interaction, queue, "wanted", "command");

    expect(openRound("g1")).toBeNull();
    expect(interaction.followUp).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("song ended") }));
  });

  it("lets one of two members asking at once open the vote, and tells the other it is on its way", async () => {
    const queue = fakeQueue();
    const first = command(member("u1"));
    const second = command(member("u2"));

    await Promise.all([voteFromInteraction(first, queue, null, "command"), voteFromInteraction(second, queue, null, "command")]);

    expect(openRound("g1")).not.toBeNull();
    expect(second.reply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("being set up") }));
  });

  it("refuses while the song is on repeat: there is no next song", async () => {
    const queue = fakeQueue();
    queue.repeatMode = 1; // QueueRepeatMode.TRACK
    const interaction = command();

    await voteFromInteraction(interaction, queue, null, "command");

    expect(openRound("g1")).toBeNull();
    expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("repeat"), flags: 64 }));
  });

  it("counts the song autoplay lines up for an empty queue as queued, not as a related song to add again", async () => {
    const queue = fakeQueue({ queued: [] });
    const lined = song("Autoplay pick");
    vi.mocked(ensureAutoplayNext).mockImplementation(async () => {
      queue.list.push(lined);
      return lined;
    });
    vi.mocked(findRelatedTracks).mockResolvedValue([song("Related 1"), song("Related 2")]);

    const { round } = await open(queue);

    expect(round.candidates[0]).toMatchObject({ track: lined, source: "queue" });
    expect(findRelatedTracks).toHaveBeenCalledWith(queue, queue.currentTrack, 3);
  });

  it("labels a song with no title by its number only", async () => {
    const queue = fakeQueue({ queued: [song("", 200_000, { author: "" }), song("Next B")] });
    const { interaction } = await open(queue);

    const row = lastPayload(interaction.card).components[0].toJSON().components.find((c: any) => c.type === 1);
    expect(row.components[0].label).toBeUndefined();
    expect(row.components[0].emoji).toBeDefined();
  });

  it("points to the vote already open instead of opening a second one", async () => {
    const queue = fakeQueue();
    const { round } = await open(queue);
    const again = command(member("u2"));

    await voteFromInteraction(again, queue, null, "command");

    expect(openRound("g1")).toBe(round);
    expect(again.reply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("already open") }));
  });
});

describe("voting", () => {
  it("counts one vote per listener, lets them change it, and shows the tally live", async () => {
    const queue = fakeQueue();
    const { round } = await open(queue);

    const first = await press(round, 1);
    expect(first.update).toHaveBeenCalledTimes(1);
    expect(round.votes.get("u1")).toBe(1);

    const change = await press(round, 2);
    expect(change.followUp).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("now") }));
    expect(round.votes.get("u1")).toBe(2);

    const same = await press(round, 2);
    expect(same.update).not.toHaveBeenCalled();
    expect(same.reply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("already voted") }));
    expect(round.votes.size).toBe(1);
  });

  it("turns away members outside the voice channel and members denied queue edits", async () => {
    const queue = fakeQueue();
    const { round } = await open(queue);

    const outsider = await press(round, 0, member("u9", "elsewhere"));
    vi.mocked(voteDenial).mockResolvedValueOnce("🔒 denied");
    const denied = await press(round, 0, member("u2"));

    expect(outsider.update).not.toHaveBeenCalled();
    expect(denied.reply).toHaveBeenCalledWith(expect.objectContaining({ content: "🔒 denied" }));
    expect(round.votes.size).toBe(0);
  });

  it("answers a button of a vote that is over", async () => {
    const press0 = await press({ id: "gone" }, 0);
    expect(press0.reply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("over") }));
  });
});

describe("closing", () => {
  const closeIn = (queue: any) => queue.currentTrack.durationMS - queue.position - CLOSE_BEFORE_END_MS;

  it("moves the winner to play next 20 s before the song ends, and shows the result", async () => {
    const queue = fakeQueue();
    const { interaction, round } = await open(queue);
    await press(round, 2, member("u1"));
    await press(round, 2, member("u2"));

    const wait = closeIn(queue);
    queue.position += wait;
    await vi.advanceTimersByTimeAsync(wait);

    expect(queue.moveTrack).toHaveBeenCalledWith(2, 0);
    expect(queue.list[0].title).toBe("Next C");
    expect(openRound("g1")).toBeNull();
    const result = lastPayload(interaction.card);
    expect(textOf(result)).toContain("The vote is in");
    expect(textOf(result)).toContain("plays next");
    expect(buttonsOf(result)).toEqual([]);
    expect(scheduleDelete).toHaveBeenLastCalledWith(interaction.card, 3 * 60_000);
  });

  it("keeps the ballot whole while it is open, and a winner autoplay had picked is the room's song from then on", async () => {
    const pick = song("Autoplay's pick", 200_000, { metadata: { autoplay: true } });
    const queue = fakeQueue({ queued: [pick, song("Next B")] });
    const { round } = await open(queue);
    expect(autoplayMakesWay(queue)).toBe(false);
    await press(round, 0);

    const wait = closeIn(queue);
    queue.position += wait;
    await vi.advanceTimersByTimeAsync(wait);

    expect(autoplayMakesWay(queue)).toBe(true);
    expect(queue.list[0]).toBe(pick);
    expect(isAutoplayPick(pick)).toBe(false);
    expect(pick.metadata).toEqual({ partyVote: true });
  });

  it("breaks a tie by queue order", async () => {
    const queue = fakeQueue();
    const { round } = await open(queue);
    await press(round, 2, member("u1"));
    await press(round, 1, member("u2"));

    queue.position += closeIn(queue);
    await vi.advanceTimersByTimeAsync(180_000);

    expect(queue.moveTrack).toHaveBeenCalledWith(1, 0);
  });

  it("leaves the queue as it was when nobody voted", async () => {
    const queue = fakeQueue();
    const { interaction } = await open(queue);

    queue.position += closeIn(queue);
    await vi.advanceTimersByTimeAsync(180_000);

    expect(queue.moveTrack).not.toHaveBeenCalled();
    expect(queue.insertTrack).not.toHaveBeenCalled();
    expect(textOf(lastPayload(interaction.card))).toContain("Nobody voted");
  });

  it("adds a winning related song in front of the queue, marked as picked by vote", async () => {
    const related = song("Related 1", 200_000, { requestedBy: { id: "bot", bot: true } });
    vi.mocked(findRelatedTracks).mockResolvedValue([related, song("Related 2")]);
    const queue = fakeQueue({ queued: [song("Only next")] });
    const { round } = await open(queue);
    await press(round, 1);

    queue.position += closeIn(queue);
    await vi.advanceTimersByTimeAsync(180_000);

    expect(queue.insertTrack).toHaveBeenCalledWith(related, 0);
    expect(related.metadata).toEqual({ partyVote: true });
  });

  it("keeps the vote open while the song is paused", async () => {
    const queue = fakeQueue();
    const { round } = await open(queue);
    await press(round, 1);
    queue.paused = true;

    await vi.advanceTimersByTimeAsync(closeIn(queue) + 30_000);

    expect(openRound("g1")).toBe(round);
    queue.paused = false;
    queue.position += closeIn(queue);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(openRound("g1")).toBeNull();
    expect(queue.moveTrack).toHaveBeenCalledWith(1, 0);
  });

  it("only counts votes of people still listening", async () => {
    const queue = fakeQueue({ listeners: ["u1", "u2", "u3"] });
    const { round } = await open(queue);
    await press(round, 2, member("u1"));
    await press(round, 2, member("u2"));
    await press(round, 1, member("u3", "voice-1"));
    queue.channel.members.delete("u1");
    queue.channel.members.delete("u2");

    queue.position += closeIn(queue);
    await vi.advanceTimersByTimeAsync(180_000);

    expect(queue.moveTrack).toHaveBeenCalledWith(1, 0);
  });

  it("closes at once when the song is skipped, and the winner that is now playing stays", async () => {
    const queue = fakeQueue();
    const { interaction, round } = await open(queue);
    await press(round, 0);
    queue.currentTrack = queue.list.shift();

    events.emit("playerStart", queue, queue.currentTrack);
    await vi.advanceTimersByTimeAsync(0);

    expect(openRound("g1")).toBeNull();
    expect(queue.moveTrack).not.toHaveBeenCalled();
    expect(textOf(lastPayload(interaction.card))).toContain("is playing now");
  });

  it("starts a winner from outside the queue when the queue ran out", async () => {
    const extra = song("Related 1");
    vi.mocked(findRelatedTracks).mockResolvedValue([extra]);
    const queue = fakeQueue({ queued: [song("Only next")] });
    const { round } = await open(queue);
    await press(round, 1);
    queue.list.length = 0;
    queue.currentTrack = null;

    events.emit("emptyQueue", queue);
    await vi.advanceTimersByTimeAsync(0);

    expect(queue.insertTrack).toHaveBeenCalledWith(extra, 0);
    expect(queue.node.play).toHaveBeenCalled();
  });

  it("plays a winning related song that is already queued from where it is, not a second time", async () => {
    const related = song("Related 1");
    vi.mocked(findRelatedTracks).mockResolvedValue([related, song("Related 2")]);
    const queue = fakeQueue({ queued: [song("Only next")] });
    const { round } = await open(queue);
    await press(round, 1);
    // Autoplay, or someone's /play, queued the same video meanwhile (another Track object).
    queue.list.push({ ...related, id: "copy" });

    queue.position += closeIn(queue);
    await vi.advanceTimersByTimeAsync(180_000);

    expect(queue.insertTrack).not.toHaveBeenCalled();
    expect(queue.moveTrack).toHaveBeenCalledWith(1, 0);
  });

  it("does not add a winner that is the song playing now", async () => {
    const queue = fakeQueue({ queued: [song("Only next")] });
    vi.mocked(findRelatedTracks).mockResolvedValue([{ ...queue.currentTrack, id: "same-video" }, song("Related 2")]);
    const { round } = await open(queue);

    expect(round.candidates.map((c: any) => c.track.id)).not.toContain("same-video");
  });

  it("a Stop that keeps the bot in voice (24/7) cancels the vote and starts nothing", async () => {
    const related = song("Related 1");
    vi.mocked(findRelatedTracks).mockResolvedValue([related, song("Related 2")]);
    const queue = fakeQueue({ queued: [song("Only next")] });
    const { interaction, round } = await open(queue);
    await press(round, 1);

    DiscordPlayerService.getInstance().stopMusic(queue);
    await vi.advanceTimersByTimeAsync(0);

    expect(openRound("g1")).toBeNull();
    expect(queue.insertTrack).not.toHaveBeenCalled();
    expect(queue.node.play).not.toHaveBeenCalled();
    expect(textOf(lastPayload(interaction.card))).toContain("The music stopped");
  });

  it("holds the panel's ended card when the vote is about to start its winner", async () => {
    const extra = song("Related 1");
    vi.mocked(findRelatedTracks).mockResolvedValue([extra]);
    const queue = fakeQueue({ queued: [song("Only next")] });
    const { round } = await open(queue);
    expect(panel.willPlayOn(queue)).toBe(false);

    await press(round, 1);
    queue.list.length = 0;
    queue.currentTrack = null;

    expect(panel.willPlayOn(queue)).toBe(true);
  });

  it("cancels when the music stops or the bot leaves", async () => {
    const queue = fakeQueue();
    const { interaction } = await open(queue);
    queue.deleted = true;

    events.emit("queueDelete", queue);
    await vi.advanceTimersByTimeAsync(0);

    expect(openRound("g1")).toBeNull();
    expect(textOf(lastPayload(interaction.card))).toContain("The music stopped");
    // No timer is left to fire later.
    await vi.advanceTimersByTimeAsync(600_000);
    expect(queue.moveTrack).not.toHaveBeenCalled();
  });

  it("closes every open card at shutdown", async () => {
    const queue = fakeQueue();
    const { interaction } = await open(queue);

    await closeAllRounds();

    expect(openRound("g1")).toBeNull();
    expect(textOf(lastPayload(interaction.card))).toContain("restarting");
  });
});

describe("nominations", () => {
  it("puts a searched song on the open ballot, with the nominator's vote", async () => {
    const queue = fakeQueue();
    const { interaction: opener, round } = await open(queue);
    const wanted = song("Wanted");
    vi.mocked(findSongFor).mockResolvedValueOnce(wanted);
    const nominator = command(member("u2"));

    await voteFromInteraction(nominator, queue, "wanted song", "command");

    expect(nominator.deferReply).toHaveBeenCalledWith({ flags: 64 });
    expect(round.candidates).toHaveLength(4);
    expect(round.candidates[3]).toMatchObject({ track: wanted, source: "nominated", nominatedBy: "u2" });
    expect(round.votes.get("u2")).toBe(3);
    expect(textOf(lastPayload(opener.card))).toContain("Wanted");
    expect(nominator.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("on the ballot") }));
  });

  it("holds a nomination to the rules of /play (here: the queue is full)", async () => {
    const queue = fakeQueue();
    await open(queue);
    vi.mocked(findSongFor).mockRejectedValueOnce(new PlayError("queueFull", { max: 5 }));
    const nominator = command(member("u2"));

    await voteFromInteraction(nominator, queue, "wanted song", "command");

    expect(findSongFor).toHaveBeenCalledWith(nominator.member, queue, "wanted song");
    expect(openRound("g1")!.candidates).toHaveLength(3);
    expect(nominator.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringMatching(/full/i) }));
  });

  it("refuses the song that is playing now", async () => {
    const queue = fakeQueue();
    await open(queue);
    vi.mocked(findSongFor).mockResolvedValueOnce({ ...queue.currentTrack, id: "other-object" });
    const nominator = command(member("u2"));

    await voteFromInteraction(nominator, queue, "this one", "command");

    expect(openRound("g1")!.candidates).toHaveLength(3);
    expect(nominator.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("playing now") }));
  });

  it("refuses a fifth song", async () => {
    const queue = fakeQueue();
    const { round } = await open(queue);
    round.candidates.push({ track: song("Fourth"), source: "nominated", nominatedBy: "u1" });
    const nominator = command(member("u2"));

    await voteFromInteraction(nominator, queue, "one more", "command");

    expect(round.candidates).toHaveLength(4);
    expect(nominator.reply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("full") }));
  });
});

describe("party mode", () => {
  it("opens a vote under the panel for each song while two or more people listen", async () => {
    settings.partyMode = true;
    const queue = fakeQueue();

    events.emit("playerStart", queue, queue.currentTrack);
    await vi.advanceTimersByTimeAsync(0);

    const round = openRound("g1");
    expect(round?.source).toBe("party");
    expect(textChannel.send).toHaveBeenCalled();
    expect(textOf(posted[0].payloads[0])).toContain("Party mode");
  });

  it("stays quiet with one listener, or with the mode off", async () => {
    settings.partyMode = true;
    const alone = fakeQueue({ listeners: ["u1"] });
    events.emit("playerStart", alone, alone.currentTrack);
    await vi.advanceTimersByTimeAsync(0);
    expect(openRound("g1")).toBeNull();

    settings.partyMode = false;
    const crowd = fakeQueue();
    events.emit("playerStart", crowd, crowd.currentTrack);
    await vi.advanceTimersByTimeAsync(0);
    expect(openRound("g1")).toBeNull();
  });

  it("stays quiet while the song loops", async () => {
    settings.partyMode = true;
    const queue = fakeQueue();
    queue.repeatMode = 1;

    events.emit("playerStart", queue, queue.currentTrack);
    await vi.advanceTimersByTimeAsync(0);

    expect(openRound("g1")).toBeNull();
  });

  it("ends its vote when the mode is turned off, but not a vote someone opened", async () => {
    settings.partyMode = true;
    const queue = fakeQueue();
    events.emit("playerStart", queue, queue.currentTrack);
    await vi.advanceTimersByTimeAsync(0);

    await endPartyRound("g1");

    expect(openRound("g1")).toBeNull();
    expect(textOf(lastPayload(posted[0]))).toContain("Party mode was turned off");

    const { round } = await open(fakeQueue());
    await endPartyRound("g1");
    expect(openRound("g1")).toBe(round);
  });
});

describe("fleet", () => {
  it("opens the vote in the session's channel when the primary forwards /party vote", async () => {
    const queue = fakeQueue();

    const answer = await voteFromBus(queue, member(), null);

    expect(answer).toEqual({ ok: true, message: expect.stringContaining("<#text-1>") });
    expect(openRound("g1")?.source).toBe("fleet");
  });

  it("reports a refusal as a failed command", async () => {
    const queue = fakeQueue();

    const answer = await voteFromBus(queue, member("u1", "elsewhere"), null);

    expect(answer.ok).toBe(false);
  });
});

describe("voteBar", () => {
  it("shows each song's share of the votes", () => {
    expect(voteBar(1, 4)).toBe("▰▰▱▱▱▱▱▱");
    expect(voteBar(0, 0)).toBe("▱▱▱▱▱▱▱▱");
    expect(voteBar(3, 3)).toBe("▰▰▰▰▰▰▰▰");
  });
});
