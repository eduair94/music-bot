import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../services/fleet/dispatcher", () => ({ servedByOtherInstance: async () => null }));

import { PermissionFlagsBits } from "discord.js";
import join from "../../commands/join";
import { DiscordPlayerService } from "../../services/discordPlayer";
import { takeRefusal, takeRefusalQuery } from "../../services/telemetry/events";

/** /join typed in a voice channel; `lacks` = permissions the bot has not got there. */
function typed({ lacks = [] as bigint[], userLimit = 0, people = 1 } = {}) {
  const voiceChannel = { id: "vc1", name: "Music", userLimit, members: { size: people, has: () => false }, permissionsFor: () => ({ has: (flag: bigint) => !lacks.includes(flag) }) };
  const interaction: any = {
    guild: { id: "g1", members: { me: { id: "bot" } } },
    channel: { id: "t1" },
    member: { voice: { channel: voiceChannel } },
    deferReply: vi.fn(async () => undefined),
    editReply: vi.fn(async () => undefined)
  };
  return interaction;
}

describe("/join", () => {
  const service = DiscordPlayerService.getInstance();
  const connect = vi.fn(async () => undefined);
  const run = async (interaction: any) => {
    vi.spyOn(service, "getPlayer").mockReturnValue({} as never);
    vi.spyOn(service, "getQueue").mockReturnValue(null);
    vi.spyOn(service, "createQueue").mockResolvedValue({ connection: null, connect } as never);
    await join.execute(interaction);
    return interaction.editReply.mock.calls.at(-1)[0];
  };
  afterEach(() => {
    connect.mockClear();
    vi.restoreAllMocks();
  });

  // Discord answers neither join, so trying means waiting for voice to time out.
  it("says why it can't get in, instead of trying for two minutes", async () => {
    const full = typed({ userLimit: 1, people: 1, lacks: [PermissionFlagsBits.MoveMembers] });
    expect((await run(full)).content).toContain("<#vc1> is full");
    expect([takeRefusal(full), takeRefusalQuery(full)]).toEqual(["cantJoin", "Full"]);

    const closed = typed({ lacks: [PermissionFlagsBits.ViewChannel] });
    expect((await run(closed)).content).toContain("I'm missing View Channel there.");
    expect(connect).not.toHaveBeenCalled();
  });

  it("joins a channel with room", async () => {
    await run(typed({ userLimit: 2, people: 1, lacks: [PermissionFlagsBits.MoveMembers] }));
    expect(connect).toHaveBeenCalledTimes(1);
  });
});
