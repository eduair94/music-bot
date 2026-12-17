import { GatewayIntentBits, Partials } from "discord.js";
import { describe, expect, it } from "vitest";
import { MODULES } from "../../../../modules/registry";
import { moduleIntents, modulePartials } from "../../../../structs/moduleLoader";
import { clientOptions } from "../../../../utils/gateway";

describe("the primary's gateway with the server-tool modules", () => {
  it("asks for reactions and invites (non-privileged) and the partials stars on old messages need", () => {
    const options = clientOptions(false, undefined, moduleIntents(MODULES), modulePartials(MODULES));
    expect(options.intents).toEqual(
      expect.arrayContaining([GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates, GatewayIntentBits.GuildMessageReactions, GatewayIntentBits.GuildInvites])
    );
    expect(options.partials).toEqual(expect.arrayContaining([Partials.Message, Partials.Reaction, Partials.User]));
  });

  it("adds no partials key when no module asks for one", () => {
    expect(clientOptions(false, undefined, [], [])).not.toHaveProperty("partials");
  });
});
