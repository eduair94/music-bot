import type { RepliableInteraction } from "discord.js";
import { type ComponentInteraction, isStringSelect, registerComponentHandler } from "../../../structs/componentRouter";
import { mention } from "../../../structs/commandRegistry";
import { i18n } from "../../../utils/i18n";
import { ACTIVITIES, type Activity, isItemId } from "../data/items";
import { runActivity } from "./activity";
import type { Action } from "./blackjackLogic";
import { runBlackjack, runMove } from "./blackjack";
import { runCraft } from "./crafting";
import { runAnswer } from "./duel";
import { runMarket, runMarketBuy, runMarketCancel } from "./market";
import { runDaily, runView } from "./profile";
import { runClaim, runQuests } from "./quests";
import { runBuyRole } from "./roleShop";
import { runSeason } from "./season";
import { runBuy, runSell, runShop, SELL_ALL_CATCHES } from "./shop";
import { tell } from "./ui";

/**
 * Every economy button and menu: custom ids `economy:<action>:…`. Cards a
 * person opened for themselves carry their id last; someone else pressing
 * gets told how to open their own.
 */

type Handler = (interaction: ComponentInteraction & RepliableInteraction, args: string[]) => Promise<unknown>;

/** Refuses presses on someone else's card; true when the presser owns it. */
async function owns(interaction: RepliableInteraction, ownerId: string | undefined, command: string): Promise<boolean> {
  if (!ownerId || ownerId === interaction.user.id) return true;
  await tell(interaction, `🔒 ${i18n.__mf("economy.notYours", { command })}`);
  return false;
}

const selected = (interaction: ComponentInteraction) => (isStringSelect(interaction) ? interaction.values[0] : undefined);

const VIEWS: Record<string, (i: RepliableInteraction) => Promise<unknown>> = {
  profile: (i) => runView(i, "profile", null, true),
  inventory: (i) => runView(i, "inventory", null, true),
  collection: (i) => runView(i, "collection", null, true),
  quests: (i) => runQuests(i, true),
  season: (i) => runSeason(i, true),
  recipes: (i) => runCraft(i, null, 1, true),
  shop: (i) => runShop(i, true)
};

const isActivity = (value: string | undefined): value is Activity => ACTIVITIES.includes(value as Activity);
const BJ_ACTIONS: readonly Action[] = ["hit", "stand", "double"];

const HANDLERS: Record<string, Handler> = {
  act: async (i, [activity, owner]) => {
    if (!isActivity(activity)) return;
    // Your own card redraws in place; someone else's "again" starts their own.
    return runActivity(i, activity, owner === i.user.id);
  },
  sell: async (i, [itemId, quantity, owner]) => {
    if (!isItemId(itemId) || !(await owns(i, owner, mention("eco", "sell")))) return;
    return runSell(i, itemId, Number(quantity) || 1, true);
  },
  sellbulk: async (i, [owner]) => {
    if (!(await owns(i, owner, mention("eco", "inventory")))) return;
    return runSell(i, SELL_ALL_CATCHES, null, true);
  },
  daily: async (i) => runDaily(i),
  view: async (i, [view, owner]) => {
    const open = VIEWS[view];
    if (!open || !(await owns(i, owner, mention("eco", "profile")))) return;
    return open(i);
  },
  qclaim: async (i, [owner]) => {
    if (!(await owns(i, owner, mention("quests")))) return;
    return runClaim(i);
  },
  bj: async (i, [id, action]) => {
    if (!id || !BJ_ACTIONS.includes(action as Action)) return;
    return runMove(i, id, action as Action);
  },
  bjnew: async (i, [bet, owner]) => {
    if (!(await owns(i, owner, mention("blackjack")))) return;
    return runBlackjack(i, Number(bet), true);
  },
  duel: async (i, [id, answer]) => {
    if (!id || (answer !== "accept" && answer !== "decline" && answer !== "cancel")) return;
    return runAnswer(i, id, answer);
  },
  mbuy: async (i, [id]) => (id ? runMarketBuy(i, id) : undefined),
  mcancel: async (i, [id]) => (id ? runMarketCancel(i, id) : undefined),
  mpage: async (i, [page, item]) => runMarket(i, item && item !== "*" && isItemId(item) ? item : null, Number(page) || 0, true),
  shop: async (i, [owner]) => {
    const value = selected(i);
    if (!value || !(await owns(i, owner, mention("eco", "shop")))) return;
    return runBuy(i, value, 1);
  },
  craft: async (i, [owner]) => {
    const value = selected(i);
    if (!value || !(await owns(i, owner, mention("craft")))) return;
    return runCraft(i, value, 1);
  },
  rolebuy: async (i, [owner]) => {
    const value = selected(i);
    if (!value || !i.inCachedGuild() || !(await owns(i, owner, mention("roles", "list")))) return;
    return runBuyRole(i, value);
  }
};

let registered = false;

export function registerEconomyComponents(): void {
  if (registered) return;
  registered = true;
  registerComponentHandler(
    "economy",
    async (interaction, [action, ...args]) => {
      const handler = HANDLERS[action];
      if (!handler || !interaction.isRepliable()) return;
      return handler(interaction as ComponentInteraction & RepliableInteraction, args);
    },
    "economy"
  );
}
