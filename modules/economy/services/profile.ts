import { ButtonStyle, type RepliableInteraction, type User } from "discord.js";
import { mention } from "../../../structs/commandRegistry";
import { i18n } from "../../../utils/i18n";
import { ACTIVITIES, type Activity, collectibles, compareItems, isBulkSellable, itemDef, type ItemKind } from "../data/items";
import { type Account, readAccount } from "./accounts";
import { coinsBoard } from "./boards";
import { levelUpNote } from "./notes";
import { levelProgress, nextDayStart, utcDay } from "./progressLogic";
import { seasonId, tierFor } from "./seasonLogic";
import { begin, isPremiumPlayer } from "./session";
import { ACCENT, ACTIVITY_EMOJI, bar, button, card, coins, itemLabel, num, RARITY_EMOJI, relTime, respond, tell, WIN, withButtons } from "./ui";
import { capacityOf, claimDaily, deposit, withdraw } from "./wallet";

/** /eco profile, inventory and collection, /daily, and the vault. */

export function displayNameOf(interaction: RepliableInteraction, user: User): string {
  const member = interaction.guild?.members.cache.get(user.id);
  return member?.displayName ?? user.globalName ?? user.username;
}

function toolsLine(account: Account): string {
  return ACTIVITIES.map((activity) => {
    const slot = account.tools[activity];
    if (!slot) return `${ACTIVITY_EMOJI[activity]} —`;
    const max = itemDef(slot.item)?.tool?.durability ?? slot.durability;
    return `${itemLabel(slot.item)} \`${num(slot.durability)}/${num(max)}\``;
  }).join(" · ");
}

function collectionCount(account: Account): { found: number; total: number } {
  const all = ACTIVITIES.flatMap((activity) => collectibles(activity));
  return { found: all.filter((item) => (account.caught[item.id] ?? 0) > 0).length, total: all.length };
}

// ----------------------------------------------------------------- profile

export async function renderProfile(account: Account, name: string, guildId: string | null, viewerId: string, nowMs = Date.now()) {
  const self = viewerId === account.userId;
  const level = levelProgress(account.xp);
  const capacity = capacityOf(account);
  const rank = guildId ? await coinsBoard.rankOf(guildId, account.userId).catch(() => null) : null;
  const points = account.season.id === seasonId(nowMs) ? account.season.points : 0;
  const tier = tierFor(points);
  const found = collectionCount(account);

  const money = [
    `👛 ${i18n.__("economy.profile.wallet")} ${coins(account.wallet)}`,
    `🏦 ${i18n.__("economy.profile.vault")} ${coins(account.vault)} / ${num(capacity)}`,
    `💰 ${i18n.__("economy.profile.net")} ${coins(account.net)}`,
    rank ? `🏆 ${i18n.__mf("economy.profile.rank", { rank: rank.rank })}` : null
  ]
    .filter(Boolean)
    .join("\n");

  const dailyReady = account.daily.lastDay !== utcDay(nowMs);
  const progress = [
    `🔥 ${i18n.__mf("economy.profile.streak", { streak: account.daily.streak, best: account.daily.best })}${
      self ? ` · ${dailyReady ? i18n.__mf("economy.profile.dailyReady", { command: mention("daily") }) : i18n.__mf("economy.profile.dailyNext", { time: relTime(nextDayStart(nowMs)) })}` : ""
    }`,
    `🏅 ${i18n.__mf("economy.profile.season", {
      tier: tier ? `${tier.emoji} ${i18n.__(`economy.season.tier.${tier.id}`)}` : i18n.__("economy.season.unranked"),
      points: num(points)
    })}`,
    `📖 ${i18n.__mf("economy.profile.collection", { found: found.found, total: found.total })}`,
    `🧰 ${toolsLine(account)}`
  ].join("\n");

  const header = `-# ${i18n.__mf("economy.profile.level", { level: level.level })} ${bar(level.into, level.span)} ${num(level.into)}/${num(level.span)} XP`;
  const container = card(ACCENT, `🪙 ${i18n.__mf("economy.profile.title", { name })}`, header, money, progress);
  if (!self) return container;
  const buttons = [
    button(`economy:view:inventory:${viewerId}`, i18n.__("economy.nav.inventory"), ButtonStyle.Secondary, "🎒"),
    button(`economy:view:quests:${viewerId}`, i18n.__("economy.nav.quests"), ButtonStyle.Secondary, "📜"),
    button(`economy:view:season:${viewerId}`, i18n.__("economy.nav.season"), ButtonStyle.Secondary, "🏅"),
    button(`economy:view:collection:${viewerId}`, i18n.__("economy.nav.collection"), ButtonStyle.Secondary, "📖")
  ];
  if (dailyReady) buttons.unshift(button(`economy:daily:${viewerId}`, i18n.__("economy.nav.daily"), ButtonStyle.Success, "🎁"));
  return withButtons(container, buttons);
}

// --------------------------------------------------------------- inventory

const GROUPS: Array<{ key: string; kinds: ItemKind[]; activity?: Activity }> = [
  { key: "consumables", kinds: ["consumable"] },
  { key: "tools", kinds: ["tool"] },
  { key: "fish", kinds: ["catch", "junk"], activity: "fish" },
  { key: "hunt", kinds: ["catch"], activity: "hunt" },
  { key: "mine", kinds: ["catch"], activity: "mine" },
  { key: "materials", kinds: ["material"] }
];

export function bulkValue(account: Account): number {
  return Object.entries(account.items).reduce((sum, [id, count]) => {
    const def = itemDef(id);
    return def && count > 0 && isBulkSellable(def) ? sum + def.value * count : sum;
  }, 0);
}

export function renderInventory(account: Account, name: string, viewerId: string) {
  const held = Object.entries(account.items)
    .filter(([, count]) => count > 0)
    .map(([id, count]) => ({ def: itemDef(id), count }))
    .filter((x): x is { def: NonNullable<ReturnType<typeof itemDef>>; count: number } => Boolean(x.def))
    .sort((a, b) => compareItems(a.def, b.def));

  const blocks: string[] = [`🧰 ${toolsLine(account)}`];
  const effects = [
    account.effects.luck ? `🍀 ${i18n.__mf("economy.activity.luckLeft", { count: account.effects.luck })}` : null,
    account.effects.bait ? `🪱 ${i18n.__mf("economy.activity.baitLeft", { count: account.effects.bait })}` : null
  ].filter(Boolean);
  if (effects.length) blocks.push(effects.join(" · "));
  for (const group of GROUPS) {
    const rows = held.filter((x) => group.kinds.includes(x.def.kind) && (!group.activity || x.def.activity === group.activity));
    if (!rows.length) continue;
    blocks.push(`**${i18n.__(`economy.inventory.group.${group.key}`)}**\n${rows.map((x) => itemLabel(x.def.id, x.count)).join(" · ")}`);
  }
  if (held.length === 0) blocks.push(i18n.__mf("economy.inventory.empty", { fish: mention("fish"), hunt: mention("hunt"), mine: mention("mine") }));

  const self = viewerId === account.userId;
  const container = card(ACCENT, `🎒 ${i18n.__mf("economy.inventory.title", { name })}`, ...blocks);
  if (!self) return container;
  const value = bulkValue(account);
  const buttons = [
    button(`economy:sellbulk:${viewerId}`, i18n.__mf("economy.inventory.sellBulk", { coins: num(value) }), ButtonStyle.Success, "🪙", value <= 0),
    button(`economy:view:recipes:${viewerId}`, i18n.__("economy.nav.recipes"), ButtonStyle.Secondary, "🔨"),
    button(`economy:view:collection:${viewerId}`, i18n.__("economy.nav.collection"), ButtonStyle.Secondary, "📖"),
    button(`economy:view:shop:${viewerId}`, i18n.__("economy.nav.shop"), ButtonStyle.Secondary, "🛒")
  ];
  container.addTextDisplayComponents((t) => t.setContent(`-# ${i18n.__mf("economy.inventory.hint", { use: mention("eco", "use"), sell: mention("eco", "sell") })}`));
  return withButtons(container, buttons);
}

// -------------------------------------------------------------- collection

export function renderCollection(account: Account, name: string) {
  const found = collectionCount(account);
  const blocks = ACTIVITIES.map((activity) => {
    const items = collectibles(activity);
    const have = items.filter((item) => (account.caught[item.id] ?? 0) > 0).length;
    const lines = items.map((item) => {
      const count = account.caught[item.id] ?? 0;
      return count > 0 ? `${RARITY_EMOJI[item.rarity]} ${itemLabel(item.id)} · ${num(count)}` : `${RARITY_EMOJI[item.rarity]} ❔ ${i18n.__("economy.collection.unknown")}`;
    });
    return [`${ACTIVITY_EMOJI[activity]} **${i18n.__(`economy.activity.${activity}.title`)}** · ${have}/${items.length}`, ...lines].join("\n");
  });
  return card(
    ACCENT,
    `📖 ${i18n.__mf("economy.collection.title", { name })}`,
    `-# ${i18n.__mf("economy.collection.summary", { found: found.found, total: found.total })} ${bar(found.found, found.total)}`,
    ...blocks
  );
}

// ------------------------------------------------------------------ runners

export type ViewName = "profile" | "inventory" | "collection";

/** /eco profile|inventory|collection [user], and their buttons. */
export async function runView(interaction: RepliableInteraction, view: ViewName, target: User | null, update = false): Promise<unknown> {
  const user = target ?? interaction.user;
  if (user.bot) return tell(interaction, `❌ ${i18n.__("economy.profile.bot")}`);
  const self = user.id === interaction.user.id;
  let account: Account | null;
  let notes: string[] = [];
  if (self) {
    const session = await begin(interaction);
    if (!session) return;
    account = session.account;
    notes = session.notes;
  } else {
    account = await readAccount(user.id);
  }
  if (!account) return tell(interaction, `🪙 ${i18n.__mf("economy.profile.none", { user: `<@${user.id}>`, command: mention("daily") })}`);
  const name = displayNameOf(interaction, user);
  const container =
    view === "inventory"
      ? renderInventory(account, name, interaction.user.id)
      : view === "collection"
        ? renderCollection(account, name)
        : await renderProfile(account, name, interaction.guildId, interaction.user.id);
  return respond(interaction, container, { update, notes });
}

export async function runDaily(interaction: RepliableInteraction): Promise<unknown> {
  const session = await begin(interaction);
  if (!session) return;
  const premium = await isPremiumPlayer(interaction.user.id, interaction.guildId);
  const result = await claimDaily(session.account, premium);
  if (!result.ok) {
    if (result.reason === "claimed") return tell(interaction, `⏳ ${i18n.__mf("economy.daily.claimed", { time: relTime(result.nextAt) })}`);
    return tell(interaction, `⚠️ ${i18n.__("economy.busy")}`);
  }
  const lines = [
    i18n.__mf("economy.daily.got", { coins: coins(result.coins) }),
    `🔥 ${i18n.__mf("economy.daily.streak", { streak: result.streak, best: result.best })}`
  ];
  if (result.bonus > 0) lines.push(`⭐ ${i18n.__mf("economy.daily.premium", { coins: coins(result.bonus) })}`);
  if (result.chest) lines.push(`🎁 ${i18n.__mf("economy.daily.chest", { command: mention("eco", "use") })}`);
  if (result.streakLost) lines.push(`-# ${i18n.__("economy.daily.streakLost")}`);
  for (const up of result.levelUps) lines.push(levelUpNote(up));
  const container = card(WIN, `🎁 ${i18n.__("economy.daily.title")}`, lines.join("\n"), `-# ${i18n.__mf("economy.daily.next", { time: relTime(nextDayStart(Date.now())) })} · 👛 ${coins(result.after.wallet)}`);
  return respond(
    interaction,
    withButtons(container, [
      button(`economy:view:quests:${interaction.user.id}`, i18n.__("economy.nav.quests"), ButtonStyle.Secondary, "📜"),
      button(`economy:view:profile:${interaction.user.id}`, i18n.__("economy.nav.profile"), ButtonStyle.Secondary, "🪙")
    ]),
    { notes: session.notes }
  );
}

/** /eco deposit|withdraw [amount] (no amount: all that fits). */
export async function runVault(interaction: RepliableInteraction, direction: "deposit" | "withdraw", amount: number | null): Promise<unknown> {
  const session = await begin(interaction);
  if (!session) return;
  const result = direction === "deposit" ? await deposit(session.account, amount) : await withdraw(session.account, amount);
  if (!result.ok) {
    if (result.reason === "busy") return tell(interaction, `⚠️ ${i18n.__("economy.busy")}`);
    return tell(interaction, `🏦 ${i18n.__mf(`economy.vault.${direction}.${result.reason}`, { command: mention("eco", "shop") })}`);
  }
  const capacity = capacityOf(result.after);
  return respond(
    interaction,
    card(
      ACCENT,
      `🏦 ${i18n.__("economy.vault.title")}`,
      i18n.__mf(`economy.vault.${direction}.done`, { coins: coins(result.moved) }),
      `👛 ${i18n.__("economy.profile.wallet")} ${coins(result.after.wallet)}\n🏦 ${i18n.__("economy.profile.vault")} ${coins(result.after.vault)} / ${num(capacity)} ${bar(result.after.vault, capacity, 8)}\n-# ${i18n.__("economy.vault.safe")}`
    ),
    { notes: session.notes }
  );
}

