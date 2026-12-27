import { describe, expect, it } from "vitest";
import guessCommand from "../../commands/guess";
import setupCommand from "../../commands/setup";
import en from "../../locales/en.json";
import { buildWelcome } from "../../services/welcome";
import { buildHelp } from "../../services/helpMenu";
import { CREW_BONUS_EVERY } from "../../services/levels/logic";
import { clipUrl } from "../../shared/clips";
import { JOIN_PASS_HOURS } from "../../shared/crew";
import { SUPPORT_INVITE_URL } from "../../shared/links";
import { categoryOf, commands } from "../../structs/commandRegistry";

/** The ordered action rows of a built welcome container, as Discord receives them. */
function rows(container: ReturnType<typeof buildWelcome>): { type: number; components: any[] }[] {
  const json = container.toJSON() as any;
  return json.components.filter((c: any) => c.type === 1);
}

describe("buildWelcome", () => {
  it("offers a Quick setup button that opens the setup flow", () => {
    const all = rows(buildWelcome("Bypass")).flatMap((r) => r.components);
    const setup = all.find((c) => c.custom_id === "setup:open");
    expect(setup, "no setup:open button in the welcome message").toBeDefined();
    expect(setup.type).toBe(2);
    expect(setup.label).toBe(en.welcome.setup);
    expect(setup.emoji?.name).toBe("⚡");
    // A link button has no custom id; this one must be clickable, not a link.
    expect(setup.url).toBeUndefined();
  });

  it("keeps the Commands, dashboard and support buttons next to it", () => {
    const first = rows(buildWelcome("Bypass")).find((r) => r.components.some((c) => c.custom_id === "setup:open"))!;
    const ids = first.components.map((c) => c.custom_id ?? c.url);
    expect(ids).toContain("setup:open");
    expect(ids).toContain("help:open");
    expect(first.components.filter((c) => c.url).length).toBe(2);
  });

  it("invites to the official server and says what joining gives", () => {
    const json = JSON.stringify(buildWelcome("Bypass").toJSON());
    expect(json).toContain(en.welcome.community);
    const join = rows(buildWelcome("Bypass")).flatMap((r) => r.components).find((c) => c.url === SUPPORT_INVITE_URL);
    expect(join?.label).toBe(en.welcome.join);
  });

  it("states the perks the server really gives", () => {
    expect(en.welcome.community).toContain(`${JOIN_PASS_HOURS} hours`);
    expect(en.welcome.community).toContain(`${100 / CREW_BONUS_EVERY}%`);
  });

  it("never puts more than 5 buttons in an action row", () => {
    const fleet = Array.from({ length: 8 }, (_, i) => ({ name: `Bypass ${i + 2}`, url: `https://example.test/${i}` }));
    for (const options of [{}, { fleet }, { missingVoiceStatus: true, fleet }]) {
      for (const row of rows(buildWelcome("Bypass", options))) {
        expect(row.components.length).toBeLessThanOrEqual(5);
      }
    }
  });

  it("fits the label in Discord's 80-character button limit", () => {
    expect(en.welcome.setup.length).toBeLessThanOrEqual(80);
  });
});

describe("clips", () => {
  const gallery = (json: any) => json.components.find((c: any) => c.type === 12);

  it("shows the first-song clip under the body", () => {
    const json = buildWelcome("Bypass").toJSON() as any;
    expect(gallery(json).items[0].media.url).toBe(clipUrl("first-song"));
    // Right after the title and the body, before the tips.
    expect(json.components.findIndex((c: any) => c.type === 12)).toBe(2);
  });

  it("has no media gallery when withClip is false", () => {
    expect((buildWelcome("Bypass", {}, false).toJSON() as any).components.some((c: any) => c.type === 12)).toBe(false);
  });

  it("help shows the category clip, not on the overview", () => {
    const helpGallery = (category?: any, withClip?: boolean) =>
      gallery(buildHelp("Bypass", category, withClip).components[0].toJSON() as any);
    expect(helpGallery("music").items[0].media.url).toBe(clipUrl("first-song"));
    expect(helpGallery("queue").items[0].media.url).toBe(clipUrl("panel"));
    expect(helpGallery("info").items[0].media.url).toBe(clipUrl("lyrics"));
    expect(helpGallery("other").items[0].media.url).toBe(clipUrl("guess"));
    // The overview lists categories; it needs at least one registered command to render.
    commands.set("setup", setupCommand as any);
    try {
      expect(helpGallery()).toBeUndefined();
    } finally {
      commands.delete("setup");
    }
    expect(helpGallery("effects")).toBeUndefined();
    expect(helpGallery("settings")).toBeUndefined();
    expect(helpGallery("music", false)).toBeUndefined();
  });
});

describe("/help and /setup", () => {
  it("files /setup under Settings and lists it there", () => {
    expect(categoryOf(setupCommand as any)).toBe("settings");
    commands.set("setup", setupCommand as any);
    try {
      const help = JSON.stringify(buildHelp("Bypass", "settings").components.map((c) => c.toJSON()));
      expect(help).toContain("/setup");
      expect(help).toContain(en.setup.description.slice(0, 40));
    } finally {
      commands.delete("setup");
    }
  });
});

describe("guess the song discovery", () => {
  it("mentions the game in the welcome tips", () => {
    const json = JSON.stringify(buildWelcome("Bypass", {}, false).toJSON());
    expect(json).toContain("plays guess the song with everyone in your voice channel");
  });

  it("hints the game on the help overview when /guess exists", () => {
    commands.set("guess", guessCommand as any);
    try {
      const help = JSON.stringify(buildHelp("Bypass").components.map((c) => c.toJSON()));
      expect(help).toContain("Up for a game?");
    } finally {
      commands.delete("guess");
    }
  });

  it("leaves the hint out when /guess is not loaded", () => {
    // The overview needs at least one command to list.
    commands.set("setup", setupCommand as any);
    try {
      const help = JSON.stringify(buildHelp("Bypass").components.map((c) => c.toJSON()));
      expect(help.includes("Up for a game?")).toBe(false);
    } finally {
      commands.delete("setup");
    }
  });
});
