import {
  ButtonBuilder,
  ButtonStyle,
  type Client,
  ContainerBuilder,
  type Guild,
  type GuildBasedChannel,
  MessageFlags,
  PermissionFlagsBits
} from "discord.js";
import { type IWeeklyChartSubscription, WeeklyChartSubscription } from "../models/WeeklyChartSubscription";
import { SPOTIFY_DATA_SITE } from "./spotifyData";
import { getRedis } from "../shared/services/redis";
import { mention } from "../structs/commandRegistry";
import { registerComponentHandler } from "../structs/componentRouter";
import { isHttpUrl, safeText } from "../utils/format";
import { localeForGuild } from "../utils/guildLocale";
import { i18n, runWithLocale } from "../utils/i18n";
import { isPrimary } from "../utils/instance";
import { runPlay } from "../utils/playFlow";
import { isCommandDisabled, serverRuleMessage } from "../utils/serverRules";
import { isoWeekKey, weeklySlot } from "../utils/weekly";
import { type ChartMarket, chartUrl, fetchChart, flagOf, marketByCode, marketName } from "./charts";
import { DatabaseService } from "./database";
import { scheduleDelete } from "./expiringPosts";
import { withTimeout } from "./growth/logic";
import type { BridgeResult } from "./linkBridge";
import { TelemetryService } from "./telemetry";
import { errorEvent } from "./telemetry/events";

/**
 * Weekly ritual, opt-in: a server manager subscribes a channel with
 * /settings weeklycharts (commands/settings/weeklyChartsHandler.ts). Every
 * Monday from WEEKLY_CHARTS_HOUR_UTC the primary posts "This week's Top 50 in
 * <country>" there: the top 10 listed, ▶️ Play the Top 50 (the /charts play
 * path), 🎮 Start a /guess round (unless /guess is off there) and the full
 * chart. One post per server per ISO week (`SET charts:weekly:<week>:<guild>
 * NX`, like the growth digest, taken right before sending); later that week
 * if the primary was down at the slot. Each post deletes itself before the
 * next one (expiringPosts).
 *
 * - The first post is the first Monday slot after subscribing: set up on a
 *   Sunday, it waits for Monday instead of posting twice in two days.
 * - Discord or the chart API having a bad hour (5xx, timeouts): tried again
 *   at the next hourly check.
 * - No access to the channel (missing permissions, Missing Access): an error
 *   event, nothing more that week; after WEEKLY_CHARTS_GIVE_UP_WEEKS such
 *   weeks in a row the subscription is removed.
 * - The channel was deleted: the subscription is removed.
 */

export const WEEKLY_CHARTS_WEEKDAY_UTC = 1;
export const WEEKLY_CHARTS_HOUR_UTC = 16;
export const WEEKLY_CHARTS_SIZE = 50;
/** Songs listed on the card; the Play button queues all WEEKLY_CHARTS_SIZE. */
export const WEEKLY_CHARTS_LISTED = 10;
/** Weeks in a row without access to the channel before the subscription is removed. */
export const WEEKLY_CHARTS_GIVE_UP_WEEKS = 2;
const CHECK_MS = 3_600_000;
/** Discord: Unknown Channel. */
const UNKNOWN_CHANNEL = 10003;
/** Discord: Missing Access, Missing Permissions. */
const NO_ACCESS = new Set([50001, 50013]);
const LOCK_TTL_S = 8 * 86_400;
/** The post is gone a few hours before the next Monday's. */
const POST_TTL_MS = 7 * 86_400_000 - 6 * 3_600_000;
const REDIS_TIMEOUT_MS = 5000;
const ACCENT = 0x1db954;
const POST_PERMISSIONS = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];

export const weeklyChartsLockKey = (isoWeek: string, guildId: string) => `charts:weekly:${isoWeek}:${guildId}`;

/** Due from Monday WEEKLY_CHARTS_HOUR_UTC:00 UTC until the week ends (a late primary still posts that week). */
export function weeklyChartsDue(now: Date): boolean {
  return now.getTime() >= weeklySlot(now, WEEKLY_CHARTS_WEEKDAY_UTC, WEEKLY_CHARTS_HOUR_UTC).getTime();
}

// ── Subscriptions ───────────────────────────────────────────────────────────

export function getWeeklyCharts(guildId: string): Promise<IWeeklyChartSubscription | null> {
  return WeeklyChartSubscription.findOne({ guildId }).lean<IWeeklyChartSubscription>();
}

export async function setWeeklyCharts(
  guildId: string,
  p: { channelId: string; country: string; userId: string },
  now: Date = new Date()
): Promise<void> {
  await WeeklyChartSubscription.updateOne(
    { guildId },
    { $set: { channelId: p.channelId, country: p.country, createdBy: p.userId, updatedAt: now, failedWeeks: 0 }, $setOnInsert: { since: now } },
    { upsert: true }
  );
}

export async function clearWeeklyCharts(guildId: string): Promise<boolean> {
  const { deletedCount } = await WeeklyChartSubscription.deleteOne({ guildId });
  return deletedCount > 0;
}

/** Whether the bot may post the weekly card in `channel` (View, Send, Embed Links). */
export function canPostWeekly(channel: Pick<GuildBasedChannel, "permissionsFor">, guild: Pick<Guild, "members">): boolean {
  const me = guild.members.me;
  return Boolean(me && channel.permissionsFor(me)?.has(POST_PERMISSIONS));
}

/** "🇦🇷 Argentina" in `locale`. */
export function marketLabel(market: ChartMarket, locale?: string | null): string {
  return `${flagOf(market.code)} ${marketName(market, locale)}`;
}

// ── Card ────────────────────────────────────────────────────────────────────

/** The weekly post: the chart's top 10 and its buttons. `locale` names the country; `guess` offers the game. */
export function buildWeeklyChartsCard(chart: BridgeResult, market: ChartMarket, opts: { locale?: string | null; guess: boolean }): ContainerBuilder {
  const songs = chart.kind === "collection" ? chart.songs : [];
  const listed = songs.slice(0, WEEKLY_CHARTS_LISTED).map((s, i) => `${i + 1}. **${safeText(s.title, 80)}** — ${safeText(s.artist, 60)}`);
  const rest = songs.length - listed.length;
  const header = [
    `### ${flagOf(market.code)} ${i18n.__mf("weekly.title", { country: marketName(market, opts.locale?.replace("_", "-")) })}`,
    ...listed,
    rest > 0 ? `-# ${i18n.__mf("weekly.more", { count: rest })}` : ""
  ]
    .filter(Boolean)
    .join("\n");
  const url = chartUrl(market.code, "top", WEEKLY_CHARTS_SIZE);
  const footer = [
    `-# ${i18n.__mf("weekly.fullChart", { link: `[${new URL(SPOTIFY_DATA_SITE).hostname}](${url})` })}`,
    `-# ${i18n.__mf("weekly.footer", { command: mention("settings", "weeklycharts") })}`
  ].join("\n");

  const container = new ContainerBuilder().setAccentColor(ACCENT);
  const cover = chart.kind === "collection" ? chart.thumbnail : null;
  if (cover && isHttpUrl(cover)) {
    container.addSectionComponents((section) =>
      section.addTextDisplayComponents((t) => t.setContent(header)).setThumbnailAccessory((thumb) => thumb.setURL(cover))
    );
  } else {
    container.addTextDisplayComponents((t) => t.setContent(header));
  }
  container.addTextDisplayComponents((t) => t.setContent(footer));

  const buttons = [
    new ButtonBuilder().setCustomId(`weekly:play:${market.code}`).setEmoji("▶️").setLabel(i18n.__("weekly.playButton")).setStyle(ButtonStyle.Primary)
  ];
  if (opts.guess) {
    buttons.push(
      new ButtonBuilder().setCustomId("guessplay:weekly").setEmoji("🎮").setLabel(i18n.__("weekly.guessButton")).setStyle(ButtonStyle.Success)
    );
  }
  buttons.push(new ButtonBuilder().setURL(url).setEmoji("📈").setLabel(i18n.__("weekly.chartButton")).setStyle(ButtonStyle.Link));
  return container.addActionRowComponents((row) => row.setComponents(buttons));
}

// ── Sweep ───────────────────────────────────────────────────────────────────

function recordFailure(guildId: string, error: unknown): void {
  const code = (error as { code?: unknown } | null)?.code;
  const message = `${(error as Error)?.message ?? String(error)}${typeof code === "number" || typeof code === "string" ? ` (${code})` : ""}`;
  console.warn(`[WeeklyCharts] Post failed in ${guildId}: ${message}`);
  TelemetryService.getInstance().record(errorEvent({ scope: "process", error: `weekly charts: ${message}`, guildId }));
}

const redisCall = <T>(call: () => Promise<T>, fallback: T) => withTimeout(Promise.resolve().then(call), REDIS_TIMEOUT_MS, fallback);

/** The channel is gone for good: the subscription goes with it. */
async function dropSubscription(sub: IWeeklyChartSubscription, why: string): Promise<void> {
  recordFailure(sub.guildId, new Error(`${why}; subscription removed`));
  await clearWeeklyCharts(sub.guildId).catch(() => false);
}

/**
 * The post could not go out this week for lack of access: the week stays
 * done (no hourly retries), and after WEEKLY_CHARTS_GIVE_UP_WEEKS such weeks
 * in a row the subscription is removed.
 */
async function failWeek(sub: IWeeklyChartSubscription, lockKey: string, error: unknown): Promise<void> {
  await redisCall(() => getRedis().set(lockKey, "1", "EX", LOCK_TTL_S, "NX"), null);
  const failedWeeks = (sub.failedWeeks ?? 0) + 1;
  if (failedWeeks >= WEEKLY_CHARTS_GIVE_UP_WEEKS) return dropSubscription(sub, `${(error as Error)?.message ?? error}, ${failedWeeks} weeks in a row`);
  recordFailure(sub.guildId, error);
  await WeeklyChartSubscription.updateOne({ guildId: sub.guildId }, { $set: { failedWeeks } }).catch(() => undefined);
}

/** Posts one server's card. True when it went out. Never throws. */
async function postOne(
  client: Client,
  sub: IWeeklyChartSubscription,
  now: Date,
  chartFor: (market: ChartMarket) => Promise<BridgeResult | null>
): Promise<boolean> {
  const lockKey = weeklyChartsLockKey(isoWeekKey(now), sub.guildId);
  // Done this week already (or Redis is down: better no post than two).
  if ((await redisCall(() => getRedis().exists(lockKey), 1)) !== 0) return false;
  // Subscribed after this week's post time: the first post is next Monday.
  if (sub.since && new Date(sub.since).getTime() > weeklySlot(now, WEEKLY_CHARTS_WEEKDAY_UTC, WEEKLY_CHARTS_HOUR_UTC).getTime()) return false;

  const guild = client.guilds.cache.get(sub.guildId);
  // The primary left the server: nothing to post; the subscription stays for if it comes back.
  if (!guild) return false;
  const channel = guild.channels.cache.get(sub.channelId);
  if (!channel) {
    await dropSubscription(sub, `channel ${sub.channelId} was deleted`);
    return false;
  }
  if (!channel.isTextBased() || !("send" in channel) || !canPostWeekly(channel, guild)) {
    await failWeek(sub, lockKey, new Error(`missing View Channel, Send Messages or Embed Links in ${sub.channelId}`));
    return false;
  }
  const market = marketByCode(sub.country) ?? marketByCode("global")!;
  // The chart API had a bad hour: try again at the next check.
  const chart = await chartFor(market).catch(() => null);
  if (!chart) return false;

  try {
    const locale = await localeForGuild(guild);
    const guess = !(await isCommandDisabled(sub.guildId, "guess"));
    const card = runWithLocale(locale, () => buildWeeklyChartsCard(chart, market, { locale, guess }));
    // Taken right before sending: two primaries (deploy overlap) never both post.
    if ((await redisCall(() => getRedis().set(lockKey, "1", "EX", LOCK_TTL_S, "NX"), null)) !== "OK") return false;
    try {
      const sent = await channel.send({ components: [card], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
      void scheduleDelete(sent, POST_TTL_MS);
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      if (code === UNKNOWN_CHANNEL) await dropSubscription(sub, `channel ${sub.channelId} was deleted`);
      else if (typeof code === "number" && NO_ACCESS.has(code)) await failWeek(sub, lockKey, error);
      else {
        // Discord had a bad moment (5xx, rate limit, network): the next hourly check tries again.
        recordFailure(sub.guildId, error);
        await redisCall(() => getRedis().del(lockKey), 0);
      }
      return false;
    }
    if (sub.failedWeeks) await WeeklyChartSubscription.updateOne({ guildId: sub.guildId }, { $set: { failedWeeks: 0 } }).catch(() => undefined);
    console.log(`[WeeklyCharts] Top ${WEEKLY_CHARTS_SIZE} ${market.code} posted in ${guild.name} (${guild.id})`);
    return true;
  } catch (error) {
    recordFailure(sub.guildId, error);
    return false;
  }
}

/** One check: when due, posts every subscribed server's card once this ISO week. Returns how many went out. Never throws. */
export async function runWeeklyCharts(client: Client, now: Date = new Date()): Promise<number> {
  if (!isPrimary || !weeklyChartsDue(now) || !DatabaseService.getInstance().isConnected()) return 0;
  try {
    const subs = await WeeklyChartSubscription.find({}).lean<IWeeklyChartSubscription[]>();
    if (!subs.length) return 0;
    // Each country's chart is fetched once per check, however many servers follow it.
    const charts = new Map<string, Promise<BridgeResult | null>>();
    const chartFor = (market: ChartMarket) => {
      if (!charts.has(market.code)) charts.set(market.code, fetchChart(market, "top", WEEKLY_CHARTS_SIZE).catch(() => null));
      return charts.get(market.code)!;
    };
    let posted = 0;
    for (const sub of subs) if (await postOne(client, sub, now, chartFor)) posted++;
    return posted;
  } catch (error) {
    console.warn("[WeeklyCharts] Check failed:", (error as Error)?.message ?? error);
    return 0;
  }
}

let started = false;

/** Primary ready: check hourly (first check a few minutes after startup). */
export function startWeeklyCharts(client: Client): void {
  if (!isPrimary || started) return;
  started = true;
  const tick = () => void runWeeklyCharts(client);
  setTimeout(tick, 3 * 60_000).unref();
  setInterval(tick, CHECK_MS).unref();
  console.log(`[WeeklyCharts] On: Mondays from ${WEEKLY_CHARTS_HOUR_UTC}:00 UTC for subscribed servers`);
}

// ── Buttons ─────────────────────────────────────────────────────────────────

/** ▶️ Play the Top 50: the chart through the /charts play path, by the server's rules for /charts. */
registerComponentHandler("weekly", async (interaction, [action, code]) => {
  if (!interaction.inCachedGuild() || !interaction.isButton() || action !== "play") return;
  const refused = await serverRuleMessage(interaction, "charts");
  if (refused) return interaction.reply({ content: refused, flags: MessageFlags.Ephemeral });
  const market = marketByCode(code) ?? marketByCode("global")!;
  return runPlay({ interaction, query: chartUrl(market.code, "top", WEEKLY_CHARTS_SIZE) });
});
