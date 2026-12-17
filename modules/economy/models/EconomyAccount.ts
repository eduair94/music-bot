import { type Model, model, models, Schema } from "mongoose";

/**
 * One economy account per person, shared by every server (one wallet and
 * vault everywhere, so the cross-server market makes sense).
 *
 * Every change is a single atomic update with its conditions in the filter
 * (`wallet: { $gte: price }`, `items.tuna: { $gte: 1 }`, a cooldown in the
 * past…), so balances never go negative and a double click is refused by
 * the database. Changes that touch two accounts go through the ledger
 * (services/ledger.ts), whose step ids land in `recentTx` so a retried step
 * never applies twice.
 *
 * `net` is wallet + vault, kept in step by every coin change, so the richest
 * board sorts on one indexed field.
 */
export interface ToolSlot {
  item: string;
  durability: number;
}

export interface IEconomyAccount {
  userId: string;
  wallet: number;
  vault: number;
  net: number;
  /** Vault expansions bought. */
  vaultUpgrades: number;
  xp: number;
  /** Coins earned from play, all time (not moved between players). */
  earned: number;
  /** itemId → count held. */
  items: Record<string, number>;
  /** Equipped tool per activity. */
  tools: { fish: ToolSlot | null; hunt: ToolSlot | null; mine: ToolSlot | null };
  /** Collection log: itemId → how many ever caught. */
  caught: Record<string, number>;
  /** When each timed action opens again: fish, hunt, mine, rob; robShield = safe from robbers until. */
  cooldowns: Record<string, Date>;
  /** Charges left of luck (any activity) and bait (fishing). */
  effects: { luck: number; bait: number };
  daily: { lastDay: string | null; streak: number; best: number };
  /** Quest counters: periodKey ("d2026-12-17", "w2026-W51") → metric → amount. */
  quests: Record<string, Record<string, number>>;
  /** Quest claims of the current periods ("d2026-12-17:0", "w2026-W51:all"). */
  questClaims: string[];
  /** Season points: coins earned from play in season `id`. */
  season: { id: string | null; points: number; lastId: string | null; lastPoints: number; lastTier: string | null };
  /** Lifetime counters: fish, hunt, mine, crafted, sold, bjHands, bjWon, duelsWon, duelsLost, robsWon, robsLost, robbed. */
  stats: Record<string, number>;
  /** Ids of the last ledger steps applied here (idempotency). */
  recentTx: string[];
  createdAt?: Date;
  updatedAt?: Date;
}

const toolSlotSchema = new Schema<ToolSlot>({ item: { type: String, required: true }, durability: { type: Number, default: 0 } }, { _id: false });

const accountSchema = new Schema<IEconomyAccount>(
  {
    userId: { type: String, required: true, unique: true },
    wallet: { type: Number, default: 0, min: 0 },
    vault: { type: Number, default: 0, min: 0 },
    net: { type: Number, default: 0 },
    vaultUpgrades: { type: Number, default: 0 },
    xp: { type: Number, default: 0 },
    earned: { type: Number, default: 0 },
    items: { type: Map, of: Number, default: {} },
    tools: {
      fish: { type: toolSlotSchema, default: null },
      hunt: { type: toolSlotSchema, default: null },
      mine: { type: toolSlotSchema, default: null }
    },
    caught: { type: Map, of: Number, default: {} },
    cooldowns: { type: Map, of: Date, default: {} },
    effects: { luck: { type: Number, default: 0 }, bait: { type: Number, default: 0 } },
    daily: { lastDay: { type: String, default: null }, streak: { type: Number, default: 0 }, best: { type: Number, default: 0 } },
    quests: { type: Schema.Types.Mixed, default: {} },
    questClaims: { type: [String], default: [] },
    season: {
      id: { type: String, default: null },
      points: { type: Number, default: 0 },
      lastId: { type: String, default: null },
      lastPoints: { type: Number, default: 0 },
      lastTier: { type: String, default: null }
    },
    stats: { type: Map, of: Number, default: {} },
    recentTx: { type: [String], default: [] }
  },
  { timestamps: true, collection: "economyaccounts", versionKey: false, minimize: false }
);

accountSchema.index({ net: -1 });
accountSchema.index({ "season.id": 1 });

export const EconomyAccount: Model<IEconomyAccount> =
  (models.EconomyAccount as Model<IEconomyAccount> | undefined) ?? model<IEconomyAccount>("EconomyAccount", accountSchema);

/**
 * Who has used the economy in which server: the richest board is per server
 * and the bot has no member list (no privileged intents), so a person joins
 * a server's boards by playing there.
 */
export interface IEconomyMember {
  guildId: string;
  userId: string;
  seenAt: Date;
}

const memberSchema = new Schema<IEconomyMember>(
  {
    guildId: { type: String, required: true },
    userId: { type: String, required: true },
    seenAt: { type: Date, default: Date.now }
  },
  { collection: "economymembers", versionKey: false }
);

memberSchema.index({ guildId: 1, userId: 1 }, { unique: true });

export const EconomyMember: Model<IEconomyMember> =
  (models.EconomyMember as Model<IEconomyMember> | undefined) ?? model<IEconomyMember>("EconomyMember", memberSchema);
