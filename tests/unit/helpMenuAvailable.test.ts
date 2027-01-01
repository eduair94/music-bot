import { SlashCommandBuilder } from "discord.js";
import { afterEach, describe, expect, it } from "vitest";
import collections from "../../commands/collections";
import playlists from "../../commands/playlists";
import type { Command } from "../../interfaces/Command";
import { buildHelp } from "../../services/helpMenu";
import { commands, setCommandId } from "../../structs/commandRegistry";
import { BOT_LOCALES, ownTranslation, runWithLocale } from "../../utils/i18n";

const fake = (name: string, isAvailable?: () => boolean) =>
  ({ data: new SlashCommandBuilder().setName(name).setDescription(`${name} things`), category: "other", isAvailable, execute: async () => undefined }) as never;

const text = (payload: ReturnType<typeof buildHelp>) => JSON.stringify(payload.components.map((c) => c.toJSON()));

describe("help menu", () => {
  afterEach(() => {
    for (const name of ["zshown", "zhidden", "zplain", "collections", "playlists"]) commands.delete(name);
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

  it.each(BOT_LOCALES)("links to personal and server playlist actions in %s", (locale) => {
    commands.set("collections", collections as Command);
    commands.set("playlists", playlists as Command);
    setCommandId("collections", "101");
    setCommandId("playlists", "102");

    const page = runWithLocale(locale, () => text(buildHelp("Bypass", "playlists")));
    for (const action of ["create", "save", "load", "import", "addcurrent"]) {
      expect(page).toContain(`</collections ${action}:101>`);
    }
    for (const action of ["create", "save", "play", "import", "add"]) {
      expect(page).toContain(`</playlists ${action}:102>`);
    }
    expect(page).toContain(ownTranslation(locale, "playlists.create.description")!.slice(0, 20));
    expect(page).not.toContain("/playlists delete");
  });
});
