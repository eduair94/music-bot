import { SlashCommandBuilder } from "discord.js";
import { afterEach, describe, expect, it } from "vitest";
import { buildHelp } from "../../services/helpMenu";
import { commands } from "../../structs/commandRegistry";

const fake = (name: string, isAvailable?: () => boolean) =>
  ({ data: new SlashCommandBuilder().setName(name).setDescription(`${name} things`), category: "other", isAvailable, execute: async () => undefined }) as never;

const text = (payload: ReturnType<typeof buildHelp>) => JSON.stringify(payload.components.map((c) => c.toJSON()));

describe("help menu", () => {
  afterEach(() => {
    for (const name of ["zshown", "zhidden", "zplain"]) commands.delete(name);
  });

  it("lists only the commands registered with Discord", () => {
    commands.set("zshown", fake("zshown", () => true));
    commands.set("zhidden", fake("zhidden", () => false));
    commands.set("zplain", fake("zplain"));

    const page = text(buildHelp("Bypass", "other", false));

    expect(page).toContain("/zshown");
    expect(page).toContain("/zplain");
    expect(page).not.toContain("/zhidden");
  });
});
