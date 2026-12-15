import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// When the music ends, the frozen player card asks "How did it sound?" (👍 /
// 👎, at most once per server a week, only after a real listen) and offers
// to keep the session as a server playlist (3+ songs). Prod 2026-12-15: the
// `feedbacks` collection had 0 rows ever; the only ask was a grey line.

const { redis, keys, submitted, saveServerPlaylist, canManage, ruleRefusal } = vi.hoisted(() => {
  const keys = new Map<string, string>();
  const redis = {
    set: async (key: string, value: string, ...args: unknown[]) => {
      if (args.includes("NX") && keys.has(key)) return null;
      keys.set(key, value);
      return "OK";
    },
    get: async (key: string) => keys.get(key) ?? null,
    exists: async (key: string) => (keys.has(key) ? 1 : 0),
    del: async (key: string) => (keys.delete(key) ? 1 : 0)
  };
  return {
    redis,
    keys,
    submitted: [] as any[],
    saveServerPlaylist: { fn: null as any },
    canManage: { value: true },
    ruleRefusal: { value: null as string | null }
  };
});

vi.mock("../../shared/services/redis", () => ({ getRedis: () => redis }));
vi.mock("../../services/feedback/submit", async (original) => ({
  ...(await original<object>()),
  // `forwarded`: whether it went to the staff channel too.
  submitFeedback: async (record: object, options?: { forward?: boolean }) => void submitted.push({ ...record, forwarded: options?.forward !== false })
}));
vi.mock("../../services/serverPlaylists", async (original) => ({
  ...(await original<object>()),
  canManageServerPlaylists: async () => canManage.value,
  saveServerPlaylist: (...args: unknown[]) => saveServerPlaylist.fn(...args),
  freeServerPlaylistName: async (_guildId: string, base: string) => base
}));
vi.mock("../../utils/serverRules", async (original) => ({
  ...(await original<object>()),
  serverRuleMessage: async () => ruleRefusal.value
}));
vi.mock("../../utils/guildLocale", () => ({ localeForGuild: async () => "en", localeForInteraction: async () => "en" }));
vi.mock("../../services/database", () => ({ DatabaseService: { getInstance: () => ({ isReady: () => true, isConnected: () => true }) } }));

import en from "../../locales/en.json";
import {
  noteSessionListen,
  noteSessionStart,
  SESSION_MAX_TRACKS,
  sessionSongCount,
  takeSession
} from "../../services/session/log";
import { checkinRecentKey } from "../../services/growth/logic";
import {
  prepareSessionOffer,
  releaseSessionOffer,
  SESSION_ASK_MIN_LISTEN_MS,
  sessionAskKey,
  sessionOffers
} from "../../services/sessionEnd";
import { buildEndedPanel } from "../../services/playerPanel";
import { TelemetryService } from "../../services/telemetry";
import { getComponentHandler } from "../../structs/componentRouter";

const song = (n: number, durationMS = 200_000) => ({
  title: `Song ${n}`,
  author: `Artist ${n}`,
  url: `https://youtu.be/${n}`,
  durationMS,
  thumbnail: `https://i.ytimg.com/${n}.jpg`
});

function playSession(guildId: string, songs: number[], listenMs = 60_000) {
  for (const n of songs) {
    noteSessionStart(guildId, song(n));
    noteSessionListen(guildId, listenMs);
  }
}

beforeEach(() => {
  vi.spyOn(TelemetryService.getInstance(), "record").mockImplementation(() => undefined);
  keys.clear();
  submitted.length = 0;
  canManage.value = true;
  ruleRefusal.value = null;
});
afterEach(() => vi.restoreAllMocks());

describe("session log", () => {
  it("keeps each song once, in the order they started, and the one it ended on", () => {
    playSession("g1", [1, 2, 1, 3]);
    const session = takeSession("g1")!;
    expect(session.tracks.map((t) => t.title)).toEqual(["Song 1", "Song 2", "Song 3"]);
    expect(session.last?.title).toBe("Song 3");
    expect(session.tracks[0]).toEqual({ title: "Song 1", author: "Artist 1", url: "https://youtu.be/1", duration: 200, thumbnail: "https://i.ytimg.com/1.jpg" });
  });

  it("remembers the longest listen and is cleared once taken", () => {
    noteSessionStart("g2", song(1));
    noteSessionListen("g2", 12_000);
    noteSessionStart("g2", song(2));
    noteSessionListen("g2", 45_000);
    expect(takeSession("g2")?.longestMs).toBe(45_000);
    expect(takeSession("g2")).toBeNull();
    // A stop recorded after the summary was taken (24/7 stop) does not start a session.
    noteSessionListen("g2", 99_000);
    expect(takeSession("g2")).toBeNull();
  });

  it("counts the song still playing for the time the player measured (pauses out, capped at its length)", () => {
    noteSessionStart("g3", song(1, 40_000));
    expect(takeSession("g3", 35_000)?.longestMs).toBe(35_000);
    noteSessionStart("g3", song(1, 40_000));
    expect(takeSession("g3", 90_000)?.longestMs).toBe(40_000);
  });

  it("never credits time nobody measured: a song with no end report counts nothing", () => {
    noteSessionStart("g3b", song(1));
    noteSessionStart("g3b", song(2));
    expect(takeSession("g3b")?.longestMs).toBe(0);
  });

  it("counts the songs that started for the tips, repeats included", () => {
    noteSessionStart("g3c", song(1));
    noteSessionStart("g3c", song(1));
    noteSessionStart("g3c", song(2));
    expect(sessionSongCount("g3c")).toBe(3);
    takeSession("g3c");
    expect(sessionSongCount("g3c")).toBe(0);
  });

  it("keeps only the latest songs of a very long session", () => {
    playSession("g4", Array.from({ length: SESSION_MAX_TRACKS + 5 }, (_, i) => i));
    const session = takeSession("g4")!;
    expect(session.tracks).toHaveLength(SESSION_MAX_TRACKS);
    expect(session.tracks[0].title).toBe("Song 5");
  });

  it("forgets songs that fell off the list, so a 24/7 session can save them again", () => {
    playSession("g4b", [...Array.from({ length: SESSION_MAX_TRACKS + 1 }, (_, i) => i), 0]);
    const session = takeSession("g4b")!;
    expect(session.tracks).toHaveLength(SESSION_MAX_TRACKS);
    expect(session.tracks.at(-1)?.title).toBe("Song 0");
  });
});

describe("what the ended card offers", () => {
  const session = (count: number, longestMs: number) => ({
    tracks: Array.from({ length: count }, (_, i) => ({ title: `S${i}`, author: "A", url: `u${i}`, duration: 100 })),
    longestMs,
    last: null
  });

  it("asks for feedback only after a real listen, never on a private bot", () => {
    expect(SESSION_ASK_MIN_LISTEN_MS).toBe(30_000);
    expect(sessionOffers(session(1, 30_000), false).ask).toBe(true);
    expect(sessionOffers(session(1, 29_999), false).ask).toBe(false);
    expect(sessionOffers(session(1, 60_000), true).ask).toBe(false);
    expect(sessionOffers(null, false)).toEqual({ ask: false, save: false });
  });

  it("offers to save a session of 3 or more songs", () => {
    expect(sessionOffers(session(3, 0), false).save).toBe(true);
    expect(sessionOffers(session(2, 0), false).save).toBe(false);
    expect(sessionOffers(session(3, 0), true).save).toBe(true);
  });
});

describe("prepareSessionOffer", () => {
  it("asks once per server a week and keeps the session for the buttons", async () => {
    playSession("g5", [1, 2, 3]);
    const first = await prepareSessionOffer("g5", takeSession("g5"), false);
    expect(first).toMatchObject({ ask: true, save: true });
    expect(keys.get(sessionAskKey("g5"))).toBe(first!.id);
    const stored = JSON.parse(keys.get(`session:ended:${first!.id}`)!);
    expect(stored.guildId).toBe("g5");
    expect(stored.tracks).toHaveLength(3);
    expect(stored.last.title).toBe("Song 3");

    playSession("g5", [4, 5, 6]);
    const second = await prepareSessionOffer("g5", takeSession("g5"), false);
    expect(second).toMatchObject({ ask: false, save: true });
  });

  it("gives the week's ask back when the card could not be shown", async () => {
    playSession("g6", [1]);
    const offer = await prepareSessionOffer("g6", takeSession("g6"), false);
    expect(offer).toMatchObject({ ask: true, save: false });
    await releaseSessionOffer("g6", offer!);
    expect(keys.has(sessionAskKey("g6"))).toBe(false);
  });

  it("offers nothing for a short session that barely played", async () => {
    playSession("g7", [1, 2], 5_000);
    expect(await prepareSessionOffer("g7", takeSession("g7"), false)).toBeNull();
    expect(keys.size).toBe(0);
  });

  it("keeps no session in Redis when this week's ask is used and there is nothing to save", async () => {
    keys.set(sessionAskKey("g7b"), "earlier");
    playSession("g7b", [1]);
    expect(await prepareSessionOffer("g7b", takeSession("g7b"), false)).toBeNull();
    expect([...keys.keys()]).toEqual([sessionAskKey("g7b")]);
  });

  it("does not ask on the day the server got its day-3 check-in", async () => {
    keys.set(checkinRecentKey("g7c"), "1");
    playSession("g7c", [1, 2, 3]);
    const offer = await prepareSessionOffer("g7c", takeSession("g7c"), false);
    expect(offer).toMatchObject({ ask: false, save: true });
    expect(keys.has(sessionAskKey("g7c"))).toBe(false);
  });
});

describe("the ended card", () => {
  const parts = (container: ReturnType<typeof buildEndedPanel>) => {
    const json = container.toJSON() as any;
    return {
      text: json.components.filter((c: any) => c.type === 10).map((c: any) => c.content).join("\n"),
      buttons: json.components.filter((c: any) => c.type === 1).flatMap((r: any) => r.components)
    };
  };

  it("asks how it sounded and offers to save the session", () => {
    const { text, buttons } = parts(buildEndedPanel("🏁 Queue ended", { keepPlaying: true, session: { id: "abc", ask: true, save: true } }));
    expect(text).toContain(en.sessionFeedback.question);
    expect(buttons.map((b: any) => b.custom_id)).toEqual(["player:keepplaying", "session:up:abc", "session:down:abc", "session:save:abc"]);
    expect(buttons[1].emoji?.name).toBe("👍");
    expect(buttons[2].emoji?.name).toBe("👎");
    expect(buttons[3].label).toBe(en.sessionFeedback.saveButton);
  });

  it("offers only the save button when this week's ask was used", () => {
    const { text, buttons } = parts(buildEndedPanel("⏹️ Playback stopped", { session: { id: "abc", ask: false, save: true } }));
    expect(text).not.toContain(en.sessionFeedback.question);
    expect(buttons.map((b: any) => b.custom_id)).toEqual(["session:save:abc"]);
  });

  it("is unchanged without an offer", () => {
    expect(parts(buildEndedPanel("⏹️ Playback stopped", { session: null })).buttons).toHaveLength(0);
  });
});

describe("answering on the ended card", () => {
  const press = (customId: string, extra: Record<string, unknown> = {}) => {
    const interaction: any = {
      customId,
      guildId: "g8",
      guild: { id: "g8", name: "Test" },
      user: { id: "1066182746399055993", username: "rook" },
      member: { id: "1066182746399055993" },
      locale: "en-US",
      inCachedGuild: () => true,
      isButton: () => !extra.modal,
      isModalSubmit: () => Boolean(extra.modal),
      reply: vi.fn(async () => undefined),
      showModal: vi.fn(async () => undefined),
      deferReply: vi.fn(async () => undefined),
      editReply: vi.fn(async () => undefined),
      ...extra
    };
    const route = getComponentHandler(customId)!;
    return { interaction, run: () => route.handler(interaction, route.args) };
  };

  async function endedSession(songs: number[]) {
    playSession("g8", songs);
    return (await prepareSessionOffer("g8", takeSession("g8"), false))!;
  }

  it("👍 stores a positive rating with the last song and thanks the member privately", async () => {
    const record = vi.mocked(TelemetryService.getInstance().record);
    const offer = await endedSession([1, 2]);
    const { interaction, run } = press(`session:up:${offer.id}`);
    await run();
    expect(submitted).toHaveLength(1);
    expect(submitted[0]).toMatchObject({
      source: "session",
      kind: "praise",
      rating: "up",
      guildId: "g8",
      userId: "1066182746399055993",
      track: { title: "Song 2", author: "Artist 2", url: "https://youtu.be/2" }
    });
    expect(interaction.reply.mock.calls[0][0].flags & 64).toBe(64);
    expect(JSON.stringify(interaction.reply.mock.calls[0][0])).toContain(en.sessionFeedback.thanksUp);
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ kind: "feedback", event: "answered", source: "session", rating: "up" }));

    // Tapping again is not a second answer.
    const again = press(`session:up:${offer.id}`);
    await again.run();
    expect(submitted).toHaveLength(1);
    expect(again.interaction.reply.mock.calls[0][0].content).toContain(en.sessionFeedback.already);

    // Nor is a 👎 after the 👍: one answer per member per card.
    const fields = { getStringSelectValues: () => ["sound"], getTextInputValue: () => "" };
    const down = press(`session:reason:${offer.id}`, { modal: true, fields });
    await down.run();
    expect(submitted).toHaveLength(1);
    expect(down.interaction.reply.mock.calls[0][0].content).toContain(en.sessionFeedback.already);
  });

  it("keeps a 👍 for the counts without sending it to the staff channel as unread", async () => {
    const offer = await endedSession([1]);
    await press(`session:up:${offer.id}`).run();
    expect(submitted[0]).toMatchObject({ rating: "up", status: "read", forwarded: false });
  });

  it("👎 opens the what-went-wrong modal; its answer is stored with the reason and text", async () => {
    const offer = await endedSession([1]);
    const { interaction, run } = press(`session:down:${offer.id}`);
    await run();
    expect(interaction.showModal).toHaveBeenCalledTimes(1);
    expect(interaction.showModal.mock.calls[0][0].toJSON().custom_id).toBe(`session:reason:${offer.id}`);

    const fields = {
      getStringSelectValues: (id: string) => (id === "reason" ? ["cutOut"] : []),
      getTextInputValue: (id: string) => (id === "text" ? "it stopped after a minute" : "")
    };
    const submit = press(`session:reason:${offer.id}`, { modal: true, fields });
    await submit.run();
    expect(submitted.at(-1)).toMatchObject({
      source: "session",
      kind: "bug",
      rating: "down",
      reason: "cutOut",
      message: "it stopped after a minute",
      track: { title: "Song 1" },
      status: "new",
      forwarded: true
    });
  });

  it("saves the played songs as a server playlist for DJs", async () => {
    const offer = await endedSession([1, 2, 3]);
    saveServerPlaylist.fn = vi.fn(async (_guild: unknown, _user: unknown, name: string, tracks: unknown[]) => ({ ok: true, name, count: tracks.length }));
    const { interaction, run } = press(`session:save:${offer.id}`);
    await run();
    expect(saveServerPlaylist.fn).toHaveBeenCalledTimes(1);
    const [, , name, tracks] = saveServerPlaylist.fn.mock.calls[0];
    expect(name).toMatch(/^Session [A-Z][a-z]{2} \d{1,2}$/);
    expect(tracks.map((t: any) => t.title)).toEqual(["Song 1", "Song 2", "Song 3"]);
    // Answered privately at once: saving takes several database round trips.
    expect(interaction.deferReply.mock.calls[0][0].flags & 64).toBe(64);
    const reply = interaction.editReply.mock.calls[0][0];
    expect(reply.content).toContain(name);
    expect(reply.content).toContain("3");
    expect(reply.content).toMatch(/playlists play/);

    // A second tap does not save a "(2)" copy: it names the playlist already saved.
    const again = press(`session:save:${offer.id}`);
    await again.run();
    expect(saveServerPlaylist.fn).toHaveBeenCalledTimes(1);
    expect(again.interaction.editReply.mock.calls[0][0].content).toContain(name);
    expect(again.interaction.editReply.mock.calls[0][0].content).toMatch(/already saved/);
  });

  it("lets the session be saved again when the save failed", async () => {
    const offer = await endedSession([1, 2, 3]);
    saveServerPlaylist.fn = vi.fn(async () => ({ ok: false, reason: "limit" }));
    await press(`session:save:${offer.id}`).run();
    saveServerPlaylist.fn = vi.fn(async (_g: unknown, _u: unknown, name: string, tracks: unknown[]) => ({ ok: true, name, count: tracks.length }));
    await press(`session:save:${offer.id}`).run();
    expect(saveServerPlaylist.fn).toHaveBeenCalledTimes(1);
  });

  it("refuses members who may not change the server playlists, like /playlists save", async () => {
    const offer = await endedSession([1, 2, 3]);
    saveServerPlaylist.fn = vi.fn();
    canManage.value = false;
    const { interaction, run } = press(`session:save:${offer.id}`);
    await run();
    expect(saveServerPlaylist.fn).not.toHaveBeenCalled();
    expect(interaction.editReply.mock.calls[0][0].content).toContain(en.playlists.needDj);

    canManage.value = true;
    ruleRefusal.value = "🚫 /playlists is disabled";
    const ruled = press(`session:save:${offer.id}`);
    await ruled.run();
    expect(saveServerPlaylist.fn).not.toHaveBeenCalled();
    expect(ruled.interaction.editReply.mock.calls[0][0].content).toBe("🚫 /playlists is disabled");
  });

  it("says so when the session is gone", async () => {
    saveServerPlaylist.fn = vi.fn();
    const { interaction, run } = press("session:save:missing");
    await run();
    expect(saveServerPlaylist.fn).not.toHaveBeenCalled();
    expect(interaction.editReply.mock.calls[0][0].content).toMatch(/can no longer be saved/);
  });
});
