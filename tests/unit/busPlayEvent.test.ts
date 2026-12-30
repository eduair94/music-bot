import { afterEach, describe, expect, it, vi } from "vitest";

// A "play" that arrives on the bus (web panel, or a song the primary handed
// over) never passes through the router, and bus documents expire in 5
// minutes: a web-panel play that found nothing left no trace (12-12, a new
// server's 4 picks in a row). Each one now leaves a command event.

vi.mock("../../utils/guildLocale", () => ({ localeForGuild: async () => "en-US" }));

import { BotCommand, type IBotCommand } from "../../models/BotCommand";
import { BUS_PLAY_EVENT, busPlayEvent, DashboardSyncService } from "../../services/dashboardSync";
import { TelemetryService } from "../../services/telemetry";

const QUERY = "https://www.youtube.com/watch?v=bixuI_GV5I0";
const NOW = new Date("2026-12-12T05:15:00Z");
const command = (overrides: Partial<IBotCommand> = {}): IBotCommand => ({
  guildId: "1580827841959039018",
  userId: "1289413616176463903",
  command: "play",
  params: { query: QUERY },
  status: "processing",
  createdAt: new Date(NOW.getTime() - 4_000),
  ...overrides
});

describe("busPlayEvent", () => {
  it("records a play that found nothing as a refusal with what was asked for", () => {
    const event = busPlayEvent(command(), { ok: false, message: "Nothing found", refused: "noResults" }, "Nothing found", NOW);
    expect(event).toMatchObject({ kind: "command", command: BUS_PLAY_EVENT, ok: true, refused: "noResults", query: QUERY, durationMs: 4000 });
    expect(event.guildId).toBe("1580827841959039018");
    expect(event.userId).toBe("1289413616176463903");
  });

  it("records a play that started a song without a refusal or a query", () => {
    const event = busPlayEvent(command(), { ok: true, message: "Now playing" }, "Now playing", NOW);
    expect(event).toMatchObject({ command: BUS_PLAY_EVENT, ok: true });
    expect(event.refused).toBeUndefined();
    expect(event.query).toBeUndefined();
  });

  it("records a play that broke as failed, with the message", () => {
    const event = busPlayEvent(command(), { ok: false, message: "boom" }, "boom", NOW);
    expect(event).toMatchObject({ command: BUS_PLAY_EVENT, ok: false, error: "boom" });
    expect(event.refused).toBeUndefined();
  });

  it("keeps the query only for a search that found nothing", () => {
    const event = busPlayEvent(command(), { ok: false, message: "join", refused: "notInVoice" }, "join", NOW);
    expect(event.refused).toBe("notInVoice");
    expect(event.query).toBeUndefined();
  });

  it("keeps the permissions the bot lacked when it can't enter the channel, as /play does", () => {
    const outcome = { ok: false, message: "locked", refused: "cantJoin", data: { missing: ["View Channel", "Connect"] } };
    expect(busPlayEvent(command(), outcome, "locked", NOW)).toMatchObject({ ok: true, refused: "cantJoin", query: "View Channel,Connect" });
  });

  it("takes the requester from requestedBy when the command has no userId", () => {
    const event = busPlayEvent(command({ userId: undefined, requestedBy: { id: "42", username: "x" } }), { ok: true, message: "" }, "", NOW);
    expect(event.userId).toBe("42");
  });
});

describe("a bus command", () => {
  const service = DashboardSyncService.getInstance() as unknown as {
    client: unknown;
    claim: (id: unknown) => Promise<boolean>;
    runCommand: (command: IBotCommand, guild: unknown) => Promise<unknown>;
    executeCommand: (command: IBotCommand) => Promise<void>;
  };

  afterEach(() => vi.restoreAllMocks());

  async function run(cmd: IBotCommand, outcome: unknown) {
    const record = vi.spyOn(TelemetryService.getInstance(), "record").mockImplementation(() => undefined);
    vi.spyOn(BotCommand, "updateOne").mockResolvedValue({} as never);
    service.client = { guilds: { cache: { get: () => ({ id: cmd.guildId }) } } };
    service.claim = async () => true;
    service.runCommand = async () => outcome;
    await service.executeCommand({ ...cmd, _id: "c1" as never });
    return record;
  }

  it("records a play's outcome", async () => {
    const record = await run(command(), { ok: false, message: "🔍 Nothing found", refused: "noResults" });
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0][0]).toMatchObject({ command: BUS_PLAY_EVENT, refused: "noResults", query: QUERY });
  });

  it("names why a play did nothing, with the /play refusal codes", async () => {
    const busPlay = (service as unknown as { busPlay: (c: IBotCommand, g: unknown) => Promise<{ ok: boolean; refused?: string }> }).busPlay.bind(service);
    expect(await busPlay(command({ params: { query: "  " } }), { id: "g1" })).toMatchObject({ ok: false, refused: "emptyQuery" });
  });

  it("carries to the other bot that the song goes before autoplay (the schema drops fields it does not know)", () => {
    const sent = new BotCommand(command({ params: { query: QUERY, overAutoplay: true } }));
    expect(sent.toObject().params).toMatchObject({ query: QUERY, overAutoplay: true });
  });

  it("records nothing for other commands (the panel's skip, pause, search)", async () => {
    const record = await run(command({ command: "search" }), { ok: true, message: "10 results" });
    expect(record).not.toHaveBeenCalled();
  });
});
