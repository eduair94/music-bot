/**
 * Every item of the economy, as typed data. An item's name is the locale key
 * `economy.item.<id>`; ids are snake_case so they are safe Mongo map keys
 * (`items.<id>` on the account).
 *
 * Catches come from /fish, /hunt and /mine; materials drop beside them and
 * feed /craft; tools wear out; consumables are spent with /eco use.
 */

export const RARITIES = ["common", "uncommon", "rare", "epic", "legendary", "mythic"] as const;
export type Rarity = (typeof RARITIES)[number];

export const ACTIVITIES = ["fish", "hunt", "mine"] as const;
export type Activity = (typeof ACTIVITIES)[number];

export type ItemKind = "catch" | "junk" | "material" | "tool" | "consumable";

export type ConsumableEffect =
  /** Luck charges: each fish/hunt/mine spends one for better odds. */
  | { type: "luck"; charges: number }
  /** Bait charges: fishing only, stacks with luck. */
  | { type: "bait"; charges: number }
  /** Clears the fish, hunt and mine cooldowns. */
  | { type: "energy" }
  /** Restores the most worn equipped tool to full. */
  | { type: "repair" }
  /** Opens into catches and coins. */
  | { type: "chest" };

export interface ToolStats {
  activity: Activity;
  /** 1 (wood) to 5 (mythril); no tool is tier 0. */
  tier: number;
  /** Uses before it breaks. */
  durability: number;
}

export interface ItemDef {
  id: string;
  kind: ItemKind;
  emoji: string;
  rarity: Rarity;
  /** Coins the shop pays for one; market prices are bounded around it. */
  value: number;
  /** Catches and junk: the activity that finds it. */
  activity?: Activity;
  /** Catches: lowest tool tier that can find it. */
  minTier?: number;
  tool?: ToolStats;
  use?: ConsumableEffect;
}

const catchItem = (id: string, activity: Activity, rarity: Rarity, value: number, emoji: string): ItemDef => ({
  id,
  kind: "catch",
  activity,
  rarity,
  value,
  emoji,
  minTier: MIN_TIER[rarity]
});

/** Better catches need better tools: an epic fish needs at least a wooden rod. */
const MIN_TIER: Record<Rarity, number> = { common: 0, uncommon: 0, rare: 0, epic: 1, legendary: 2, mythic: 3 };

export const TOOL_MATERIALS = ["wood", "copper", "iron", "gold", "mythril"] as const;
export type ToolMaterial = (typeof TOOL_MATERIALS)[number];

const TOOL_KIND: Record<Activity, { prefix: string; emoji: string }> = {
  fish: { prefix: "rod", emoji: "🎣" },
  hunt: { prefix: "bow", emoji: "🏹" },
  mine: { prefix: "pickaxe", emoji: "⛏️" }
};
const TOOL_DURABILITY = [40, 80, 140, 220, 350];
const TOOL_VALUE = [150, 600, 1_800, 5_000, 15_000];
const TOOL_RARITY: Rarity[] = ["common", "uncommon", "rare", "epic", "legendary"];

/** Tool id for an activity and tier, e.g. ("fish", 3) → "rod_iron". */
export function toolId(activity: Activity, tier: number): string {
  return `${TOOL_KIND[activity].prefix}_${TOOL_MATERIALS[tier - 1]}`;
}

export function toolEmoji(activity: Activity): string {
  return TOOL_KIND[activity].emoji;
}

const tools: ItemDef[] = ACTIVITIES.flatMap((activity) =>
  TOOL_MATERIALS.map((_, i) => ({
    id: toolId(activity, i + 1),
    kind: "tool" as const,
    emoji: TOOL_KIND[activity].emoji,
    rarity: TOOL_RARITY[i],
    value: TOOL_VALUE[i],
    tool: { activity, tier: i + 1, durability: TOOL_DURABILITY[i] }
  }))
);

const list: ItemDef[] = [
  // Fishing
  { id: "boot", kind: "junk", activity: "fish", rarity: "common", value: 2, emoji: "🥾" },
  { id: "tin_can", kind: "junk", activity: "fish", rarity: "common", value: 3, emoji: "🥫" },
  catchItem("minnow", "fish", "common", 8, "🐟"),
  catchItem("sardine", "fish", "common", 12, "🐟"),
  catchItem("trout", "fish", "uncommon", 30, "🐠"),
  catchItem("salmon", "fish", "uncommon", 40, "🐠"),
  catchItem("pufferfish", "fish", "rare", 90, "🐡"),
  catchItem("tuna", "fish", "rare", 120, "🐟"),
  catchItem("octopus", "fish", "epic", 280, "🐙"),
  catchItem("swordfish", "fish", "epic", 320, "🗡️"),
  catchItem("shark", "fish", "legendary", 950, "🦈"),
  catchItem("golden_koi", "fish", "mythic", 3_200, "✨"),
  // Hunting
  catchItem("squirrel", "hunt", "common", 8, "🐿️"),
  catchItem("rabbit", "hunt", "common", 12, "🐇"),
  catchItem("duck", "hunt", "uncommon", 30, "🦆"),
  catchItem("boar", "hunt", "uncommon", 45, "🐗"),
  catchItem("deer", "hunt", "rare", 100, "🦌"),
  catchItem("fox", "hunt", "rare", 115, "🦊"),
  catchItem("wolf", "hunt", "epic", 290, "🐺"),
  catchItem("bear", "hunt", "epic", 340, "🐻"),
  catchItem("white_stag", "hunt", "legendary", 1_000, "🦌"),
  catchItem("phoenix", "hunt", "mythic", 3_400, "🔥"),
  // Mining (ores double as crafting metals)
  catchItem("coal", "mine", "common", 6, "⚫"),
  catchItem("copper_ore", "mine", "common", 10, "🟠"),
  catchItem("iron_ore", "mine", "uncommon", 25, "⚙️"),
  catchItem("silver_ore", "mine", "uncommon", 40, "⚪"),
  catchItem("gold_ore", "mine", "rare", 90, "🟡"),
  catchItem("amethyst", "mine", "rare", 110, "🟣"),
  catchItem("emerald", "mine", "epic", 300, "💚"),
  catchItem("sapphire", "mine", "epic", 320, "🔷"),
  catchItem("diamond", "mine", "legendary", 1_000, "💎"),
  catchItem("mythril", "mine", "mythic", 3_500, "🌌"),
  // Materials: dropped beside a catch
  { id: "fiber", kind: "material", rarity: "common", value: 4, emoji: "🧵" },
  { id: "wood", kind: "material", rarity: "common", value: 4, emoji: "🪵" },
  { id: "leather", kind: "material", rarity: "common", value: 6, emoji: "🟫" },
  { id: "stone", kind: "material", rarity: "common", value: 3, emoji: "🪨" },
  // Consumables
  { id: "bait", kind: "consumable", rarity: "common", value: 20, emoji: "🪱", use: { type: "bait", charges: 5 } },
  { id: "luck_charm", kind: "consumable", rarity: "rare", value: 200, emoji: "🍀", use: { type: "luck", charges: 10 } },
  { id: "energy_drink", kind: "consumable", rarity: "uncommon", value: 80, emoji: "⚡", use: { type: "energy" } },
  { id: "repair_kit", kind: "consumable", rarity: "uncommon", value: 130, emoji: "🧰", use: { type: "repair" } },
  { id: "chest", kind: "consumable", rarity: "epic", value: 250, emoji: "🎁", use: { type: "chest" } },
  ...tools
];

export const ITEMS: ReadonlyMap<string, ItemDef> = new Map(list.map((item) => [item.id, item]));

export function itemDef(id: string): ItemDef | undefined {
  return ITEMS.get(id);
}

export function isItemId(id: string | null | undefined): id is string {
  return typeof id === "string" && ITEMS.has(id);
}

/** Catches (and junk) an activity can bring up, in rarity order. */
export function catchesOf(activity: Activity): ItemDef[] {
  return [...ITEMS.values()].filter((item) => (item.kind === "catch" || item.kind === "junk") && item.activity === activity);
}

/** Collection entries: the catches of an activity (junk is not collected). */
export function collectibles(activity: Activity): ItemDef[] {
  return catchesOf(activity).filter((item) => item.kind === "catch");
}

/** Ordering for lists: kind, then rarity, then value. */
const KIND_ORDER: Record<ItemKind, number> = { tool: 0, consumable: 1, catch: 2, junk: 3, material: 4 };
export function compareItems(a: ItemDef, b: ItemDef): number {
  return (
    KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
    (a.activity ?? "").localeCompare(b.activity ?? "") ||
    RARITIES.indexOf(a.rarity) - RARITIES.indexOf(b.rarity) ||
    a.value - b.value
  );
}

/**
 * What "sell fish & game" sells in one go: fish, game and junk below
 * legendary. Ores and gems stay (they are crafting metals), and legendary or
 * mythic catches stay for the market, where they fetch more.
 */
export function isBulkSellable(item: ItemDef): boolean {
  if (item.kind === "junk") return true;
  return item.kind === "catch" && item.activity !== "mine" && RARITIES.indexOf(item.rarity) < RARITIES.indexOf("legendary");
}
