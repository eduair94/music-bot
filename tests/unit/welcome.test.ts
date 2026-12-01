import { describe, expect, it } from "vitest";
import setupCommand from "../../commands/setup";
import en from "../../locales/en.json";
import { buildWelcome } from "../../services/welcome";
import { buildHelp } from "../../services/helpMenu";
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
    const [first] = rows(buildWelcome("Bypass"));
    const ids = first.components.map((c) => c.custom_id ?? c.url);
    expect(ids).toContain("setup:open");
    expect(ids).toContain("help:open");
    expect(first.components.filter((c) => c.url).length).toBe(2);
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
