import { MessageFlags } from "discord.js";
import { describe, expect, it, vi } from "vitest";

// A saved collection (or an AI playlist) the bot refuses before loading
// anything still "succeeds" as a command: the reason is noted for the
// telemetry, as /play's refusals are.

vi.mock("../../services/discordPlayer", () => ({
  DiscordPlayerService: { getInstance: () => ({ isInitialized: () => true, getQueue: () => null }) },
  isGuessGameQueue: () => false
}));
vi.mock("../../services/fleet/dispatcher", () => ({ dispatchPlay: vi.fn() }));
vi.mock("../../utils/playFlow", () => ({
  dispatchAfterWait: vi.fn(async () => false),
  runPlay: vi.fn(),
  PlayRejection: class {},
  playRejectionMessage: () => "refused"
}));
vi.mock("../../services/guildSettings", () => ({
  GuildSettingsService: {
    getInstance: () => ({
      getSettings: async () => ({ maxSongDuration: 600, maxQueueSize: 100 }),
      isVoiceChannelAllowed: async () => true
    })
  }
}));
vi.mock("../../utils/premiumCheck", () => ({ hasPremiumFeature: vi.fn(async () => false), premiumFeaturesOf: vi.fn(async () => new Set()) }));

import { loadCollection } from "../../services/collectionPlayback";
import { takeRefusal } from "../../services/telemetry/events";
import { ACK_AFTER_MS, guardAck } from "../../utils/ackGuard";
import { runPlay } from "../../utils/playFlow";

const song = (title: string, duration = 200) => ({ title, author: "Artist", url: `https://www.youtube.com/watch?v=${title}`, duration });

function interaction(inVoice: boolean) {
  return {
    guildId: "g1",
    guild: { id: "g1", members: { me: { voice: { channel: null } } } },
    user: { id: "u1" },
    member: { voice: { channel: inVoice ? { id: "v1", permissionsFor: () => ({ has: () => true }) } : null } },
    deferred: true,
    replied: false,
    editReply: vi.fn(async () => undefined),
    reply: vi.fn(async () => undefined)
  };
}

const load = (i: ReturnType<typeof interaction>, tracks: ReturnType<typeof song>[]) =>
  loadCollection(i as any, { name: "mix", tracks } as any, "end", false);

describe("a collection refused before anything is loaded", () => {
  it("notes an empty collection", async () => {
    const i = interaction(true);
    await load(i, []);
    expect(takeRefusal(i)).toBe("empty");
  });

  it("notes one whose songs are all longer than the server allows", async () => {
    const i = interaction(true);
    await load(i, [song("long", 3600)]);
    expect(takeRefusal(i)).toBe("tooLong");
  });

  it("notes why /play would refuse it now (here: not in voice)", async () => {
    const i = interaction(false);
    await load(i, [song("a")]);
    expect(takeRefusal(i)).toBe("notInVoice");
    expect(runPlay).not.toHaveBeenCalled();
    expect(i.editReply).toHaveBeenCalledOnce();
  });
});

describe("a /playlists play refused", () => {
  const said: string[] = [];
  const isPrivate = (options: any) => Boolean(Number(options?.flags ?? 0) & MessageFlags.Ephemeral);

  /** The command as Discord hands it over, with the guard on it; what the channel and the member get goes to `said`. */
  function slash() {
    said.length = 0;
    const say = (what: string, done: "deferred" | "replied") =>
      vi.fn(async (options?: any) => {
        said.push(`${what} ${isPrivate(options) ? "private" : "public"}`);
        i[done] = true;
      });
    const i: any = {
      ...interaction(false),
      commandName: "playlists",
      createdTimestamp: Date.now(),
      inCachedGuild: () => true,
      deferred: false,
      deferReply: say("defer", "deferred"),
      reply: say("reply", "replied"),
      editReply: say("edit", "replied"),
      followUp: say("followUp", "replied"),
      deleteReply: vi.fn(async () => void said.push("delete"))
    };
    guardAck(i);
    return i;
  }

  it("is told only to the member, in time or late", async () => {
    vi.useFakeTimers();
    try {
      const inTime = slash();
      await load(inTime, [song("a")]);
      expect(said).toEqual(["reply private"]);

      const late = slash();
      await vi.advanceTimersByTimeAsync(ACK_AFTER_MS);
      await load(late, [song("a")]);
      expect(said).toEqual(["defer public", "delete", "followUp private"]);
    } finally {
      vi.useRealTimers();
    }
  });
});
