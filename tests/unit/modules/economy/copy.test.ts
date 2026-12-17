import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import en from "../../../../locales/en.json";
import { ACTIVITIES, ITEMS, RARITIES } from "../../../../modules/economy/data/items";
import { QUEST_METRICS } from "../../../../modules/economy/data/quests";
import { SEASON_TIERS } from "../../../../modules/economy/data/seasons";

const ROOT = fileURLToPath(new URL("../../../../modules/economy/", import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? sources(join(dir, entry.name)) : entry.name.endsWith(".ts") ? [join(dir, entry.name)] : []
  );
}

function lookup(key: string): unknown {
  return key.split(".").reduce<unknown>((node, part) => (node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined), en);
}

const has = (key: string) => typeof lookup(key) === "string" && (lookup(key) as string).trim() !== "";

describe("economy copy", () => {
  it("has English text for every key the module names", () => {
    const keys = new Set<string>();
    for (const file of sources(ROOT)) for (const match of readFileSync(file, "utf8").matchAll(/"(economy\.[A-Za-z0-9_.]+)"/g)) keys.add(match[1]);
    expect(keys.size).toBeGreaterThan(100);
    expect([...keys].filter((key) => !has(key))).toEqual([]);
  });

  it("has a name for every item and every rarity, activity, tier and quest", () => {
    const keys = [
      ...[...ITEMS.keys()].map((id) => `economy.item.${id}`),
      ...RARITIES.map((r) => `economy.rarity.${r}`),
      ...SEASON_TIERS.map((t) => `economy.season.tier.${t}`),
      ...QUEST_METRICS.map((m) => `economy.quests.metric.${m}`),
      ...ACTIVITIES.flatMap((a) => ["title", "again", "caught", "miss", "cooldown"].map((k) => `economy.activity.${a}.${k}`)),
      ...ACTIVITIES.map((a) => `economy.craft.group.${a}`),
      ...["blackjack", "win", "push", "lose", "bust", "dealerBlackjack"].map((o) => `economy.blackjack.outcome.${o}`)
    ];
    expect(keys.filter((key) => !has(key))).toEqual([]);
  });

  it("keeps slash command descriptions within Discord's 100 characters", () => {
    const groups = ["economy.cmd", "economy.eco", "economy.option", "economy.roles.cmd"];
    for (const group of groups) {
      for (const [key, text] of Object.entries(lookup(group) as Record<string, string>)) {
        expect(text.length, `${group}.${key}`).toBeLessThanOrEqual(100);
      }
    }
  });

  it("names the module for the settings screens", () => {
    expect(has("modules.economy.name")).toBe(true);
    expect(has("modules.economy.description")).toBe(true);
  });
});
