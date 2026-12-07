import { beforeEach, describe, expect, it, vi } from "vitest";

// AI radio and /ai playlist ask Claude for songs, which costs a daily use:
// a member outside voice is given the time to join first (like /play), and
// the AI is asked only once they are in a channel.

vi.mock("../../utils/playFlow", () => ({
  awaitVoiceJoin: vi.fn(),
  runPlay: vi.fn(async () => null)
}));
vi.mock("../../services/ai/aiAccess", () => ({
  AI_RADIO_BATCH: 10,
  aiAccess: vi.fn(async () => ({ premium: true, unlimited: false, daily: 5, radioBatches: 3 })),
  consumeQuota: vi.fn(async () => true),
  genBucket: () => "bucket",
  refundQuota: vi.fn(async () => undefined)
}));
vi.mock("../../services/ai/playlistGenerator", async (original) => ({
  ...(await original<object>()),
  generatePlaylist: vi.fn(async () => {
    throw new Error("the AI is not part of this test");
  })
}));
vi.mock("../../services/collectionPlayback", () => ({ loadCollection: vi.fn() }));

import ai from "../../commands/ai";
import { startAiRadio } from "../../commands/radio";
import { consumeQuota } from "../../services/ai/aiAccess";
import { takeRefusal } from "../../services/telemetry/events";
import { generatePlaylist } from "../../services/ai/playlistGenerator";
import { awaitVoiceJoin } from "../../utils/playFlow";

function interaction(options: { play?: boolean | null } = {}) {
  const i = {
    guildId: "g1",
    user: { id: "u1" },
    member: { voice: { channel: null, channelId: null } },
    deferred: false,
    replied: false,
    inCachedGuild: () => true,
    options: {
      getSubcommand: () => "playlist",
      getString: () => "rainy day jazz",
      getInteger: () => null,
      getBoolean: (name: string) => (name === "play" ? options.play ?? null : null)
    },
    reply: vi.fn(async () => undefined),
    deferReply: vi.fn(async () => {
      i.deferred = true;
    }),
    editReply: vi.fn(async () => undefined),
    followUp: vi.fn(async () => undefined)
  };
  return i;
}

/** The member was told to join a channel and did not: the notice became the refusal. */
const neverJoins = () =>
  vi.mocked(awaitVoiceJoin).mockImplementationOnce(async (i: any) => {
    i.replied = true;
    return false;
  });
/** The member was told to join a channel and did: the notice is the reply. */
const joinsAfterNotice = () =>
  vi.mocked(awaitVoiceJoin).mockImplementationOnce(async (i: any) => {
    i.replied = true;
    return true;
  });
/** The member was already in a channel. */
const alreadyInVoice = () => vi.mocked(awaitVoiceJoin).mockResolvedValueOnce(true);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(awaitVoiceJoin).mockReset();
});

describe.each([
  ["AI radio", (i: ReturnType<typeof interaction>) => startAiRadio(i as any, "rainy day jazz")],
  ["/ai playlist", (i: ReturnType<typeof interaction>) => ai.execute(i as any)]
])("%s for a member outside voice", (_name, run) => {
  it("asks the AI nothing and uses up nothing when the member does not join", async () => {
    neverJoins();
    const i = interaction();

    await run(i);

    expect(awaitVoiceJoin).toHaveBeenCalledOnce();
    expect(consumeQuota).not.toHaveBeenCalled();
    expect(generatePlaylist).not.toHaveBeenCalled();
    expect(i.deferReply).not.toHaveBeenCalled();
    expect(i.editReply).not.toHaveBeenCalled();
  });

  it("goes on once the member joins, answering in place of the notice", async () => {
    joinsAfterNotice();
    const i = interaction();

    await run(i);

    expect(i.deferReply).not.toHaveBeenCalled();
    expect(generatePlaylist).toHaveBeenCalledOnce();
    // The AI failed (on purpose here): its answer is an edit of the reply the notice started.
    expect(i.editReply).toHaveBeenCalledOnce();
  });

  it("defers as before when the member was already in voice", async () => {
    alreadyInVoice();
    const i = interaction();

    await run(i);

    expect(i.deferReply).toHaveBeenCalledOnce();
    expect(generatePlaylist).toHaveBeenCalledOnce();
  });
});

describe.each([
  ["AI radio", (i: ReturnType<typeof interaction>) => startAiRadio(i as any, "rainy day jazz")],
  ["/ai playlist", (i: ReturnType<typeof interaction>) => ai.execute(i as any)]
])("%s that plays nothing after the member joined", (_name, run) => {
  // A refusal noted after a wait tells the weekly report the member joined and got no music.
  it("notes the day's AI uses running out", async () => {
    joinsAfterNotice();
    vi.mocked(consumeQuota).mockResolvedValueOnce(false);
    const i = interaction();

    await run(i);

    expect(takeRefusal(i)).toBe("aiQuota");
  });

  it("notes the AI failing", async () => {
    joinsAfterNotice();
    const i = interaction();

    await run(i);

    expect(takeRefusal(i)).toBe("ai_error");
  });
});

describe("/ai playlist", () => {
  it("keeps its own hint when the member does not join: the playlist can be shown without playing it", async () => {
    neverJoins();

    await ai.execute(interaction() as any);

    expect(vi.mocked(awaitVoiceJoin).mock.calls[0][1]).toMatch(/play:False/);
  });

  it("needs no voice channel when it only shows the playlist", async () => {
    const i = interaction({ play: false });

    await ai.execute(i as any);

    expect(awaitVoiceJoin).not.toHaveBeenCalled();
    expect(i.deferReply).toHaveBeenCalledOnce();
  });
});
