import { ButtonBuilder, ButtonStyle, type Client, ContainerBuilder, type Guild } from "discord.js";
import { BotEvent } from "../../models/BotEvent";
import { GuildAcquisition, type IGuildAcquisition } from "../../models/GuildAcquisition";
import { PlayHistory } from "../../models/PlayHistory";
import { pseudoClientId, sendGaEvents } from "../../shared/gaMeasurement";
import { SUPPORT_INVITE_URL } from "../../shared/links";
import type { BotEventKind } from "../../shared/types";
import { mention } from "../../structs/commandRegistry";
import { safeText } from "../../utils/format";
import { localeForGuild } from "../../utils/guildLocale";
import { i18n, runWithLocale } from "../../utils/i18n";
import { isPrimary } from "../../utils/instance";
import { getRedis } from "../../shared/services/redis";
import { addClip, sendWithClipFallback } from "../clipMedia";
import { DatabaseService } from "../database";
import { scheduleDelete } from "../expiringPosts";
import { stationMenuRow } from "../stationMenu";
import { GuildSettingsService } from "../guildSettings";
import { TelemetryService } from "../telemetry";
import { feedbackEvent } from "../telemetry/events";
import { pickChannel } from "../welcome";
import { buildCheckinCard } from "./checkin";
import {
  activationNudgeEligible,
  activationNudgeWindow,
  CHECKIN_POST_TTL_MS,
  checkinEligible,
  checkinRecentKey,
  checkinWindow,
  FEEDBACK_ASK_GAP_S,
  returnNudgeEligible,
  returnNudgeWindow,
  sessionAskedRecently,
  sessionAskKey,
  withTimeout
} from "./logic";

/**
 * Two one-time cards for new servers, in the channel the welcome card picks.
 * Primary only, hourly, claimed in Mongo before posting so they never repeat.
 * Never ping.
 *
 * - Activation nudge: added Bypass 24-72 h ago and never played a song: "ready
 *   when you are" (how to start, Quick setup, help). Claim `activationNudgeAt`;
 *   whether it works: rows with firstPlayAt > activationNudgeAt.
 * - Return nudge: first song 48-96 h ago and nothing since that first session
 *   (no song, command or game): "back for another round?" with the last song
 *   played there, /play, /radio and /guess. Claim `returnNudgeAt`; whether it
 *   works: plays after it.
 * - Day-3 check-in: added Bypass 48-96 h ago and played at least once: "what
 *   would you add or change?" with 👍 / 👎 / Suggest something
 *   (services/growth/checkin.ts). Claim `checkinAt`; runs after the return
 *   nudges and waits 24 h after either nudge and after the ended player's
 *   "How did it sound?"; skipped where the server turned the now-playing card
 *   or tips off. Deletes itself after a week. Answers: `feedbacks` source
 *   "checkin".
 */

const SWEEP_MS = 60 * 60 * 1000;
const FIRST_SWEEP_MS = 5 * 60 * 1000;
/**
 * Upper bound of cards posted per sweep and card, so a backlog never floods
 * Discord. Rows are not capped: the windows hold a few rows, and a cap there
 * would let rows that need no card hide the ones that do.
 */
const MAX_PER_SWEEP = 20;

let started = false;

export function buildActivationNudge(withClip = true): ContainerBuilder {
  const text = [
    `### 🎧 ${i18n.__("growth.activation.title")}`,
    i18n.__mf("growth.activation.body", { play: mention("play"), radio: mention("radio") }),
    `-# ${i18n.__("growth.activation.hint")}`
  ].join("\n");
  const container = new ContainerBuilder().setAccentColor(0xf8aa2a).addTextDisplayComponents((t) => t.setContent(text));
  if (withClip) addClip(container, "first-song");
  return container.addActionRowComponents(stationMenuRow("nudge")).addActionRowComponents((row) =>
      row.setComponents(
        new ButtonBuilder().setCustomId("setup:open").setEmoji("⚡").setLabel(i18n.__("welcome.setup")).setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId("help:open").setEmoji("📖").setLabel(i18n.__("welcome.commands")).setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setURL(SUPPORT_INVITE_URL).setEmoji("💬").setLabel(i18n.__("welcome.support")).setStyle(ButtonStyle.Link)
      )
    );
}

/** The "come back" card; `song` is the last song a member asked for there (null: none known). */
export function buildReturnNudge(song: string | null, withClip = true): ContainerBuilder {
  const commands = { play: mention("play"), radio: mention("radio") };
  const text = [
    `### 🎶 ${i18n.__("growth.returning.title")}`,
    song
      ? i18n.__mf("growth.returning.bodySong", { ...commands, song: `**${safeText(song, 100)}**` })
      : i18n.__mf("growth.returning.body", commands),
    `-# ${i18n.__mf("growth.returning.hint", { guess: mention("guess", "start") })}`
  ].join("\n");
  const container = new ContainerBuilder().setAccentColor(0xf8aa2a).addTextDisplayComponents((t) => t.setContent(text));
  if (withClip) addClip(container, "guess");
  return container.addActionRowComponents(stationMenuRow("return")).addActionRowComponents((row) =>
    row.setComponents(
      new ButtonBuilder().setCustomId("help:open").setEmoji("📖").setLabel(i18n.__("welcome.commands")).setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setURL(SUPPORT_INVITE_URL).setEmoji("💬").setLabel(i18n.__("welcome.support")).setStyle(ButtonStyle.Link)
    )
  );
}

interface OneTimeCard {
  /** Acquisition field that marks the card as posted; claimed before posting. */
  claimField: "activationNudgeAt" | "returnNudgeAt" | "checkinAt";
  /** Extra condition the claim re-checks, so a change since the read stops the post. */
  claimAlso?: Record<string, unknown>;
  build: (withClip: boolean) => ContainerBuilder;
  gaEvent: string;
  label: string;
  /** Delete the card after this long (none: it stays). */
  ttlMs?: number;
}

/** Claim the card for this server, then post it. True when this process posted it. */
async function postOnce(guild: Guild, row: IGuildAcquisition, card: OneTimeCard, now: number): Promise<boolean> {
  const channel = pickChannel(guild);
  if (!channel) return false;
  // Claim first: two primaries (deploy overlap) never double-post.
  const claim = await GuildAcquisition.updateOne(
    { guildId: row.guildId, [card.claimField]: { $exists: false }, ...card.claimAlso },
    { $set: { [card.claimField]: new Date(now) } }
  );
  if (claim.modifiedCount !== 1) return false;
  try {
    const locale = await localeForGuild(guild);
    const sent = await sendWithClipFallback(channel, (withClip) => runWithLocale(locale, () => card.build(withClip)));
    if (card.ttlMs) void scheduleDelete(sent, card.ttlMs);
    console.log(`[Growth] ${card.label} posted in ${guild.name} (${guild.id}) #${channel.name}`);
    await sendGaEvents({ clientId: pseudoClientId(`guild.${guild.id}`) }, [{ name: card.gaEvent, params: { source: row.ref } }]);
    return true;
  } catch (error) {
    console.warn(`[Growth] ${card.label} failed for ${guild.id}:`, (error as Error)?.message ?? error);
    return false;
  }
}

/** One pass: remind every eligible quiet server the primary is in. Returns how many were reminded. */
export async function sweepActivationNudges(client: Client, now = Date.now()): Promise<number> {
  if (!isPrimary || !DatabaseService.getInstance().isConnected()) return 0;
  const { joinedAfter, joinedBefore } = activationNudgeWindow(now);
  const rows = await GuildAcquisition.find({
    joinedAt: { $gte: joinedAfter, $lte: joinedBefore },
    firstPlayAt: { $exists: false },
    leftAt: { $exists: false },
    activationNudgeAt: { $exists: false },
    backfilled: { $ne: true }
  }).lean<IGuildAcquisition[]>();

  let sent = 0;
  for (const row of rows) {
    if (sent >= MAX_PER_SWEEP) break;
    if (!activationNudgeEligible(row, now)) continue;
    const guild = client.guilds.cache.get(row.guildId);
    if (!guild) continue;
    const posted = await postOnce(guild, row, {
      claimField: "activationNudgeAt",
      // A song arriving meanwhile stops the reminder.
      claimAlso: { firstPlayAt: { $exists: false } },
      build: (withClip) => buildActivationNudge(withClip),
      gaEvent: "activation_nudge",
      label: "Activation nudge"
    }, now);
    if (posted) sent++;
  }
  return sent;
}

/** The latest song played in a server (autoplay included when `requestedOnly` is false). */
async function latestPlay(guildId: string, requestedOnly: boolean): Promise<{ playedAt: Date; title: string } | null> {
  const filter = requestedOnly ? { guildId, autoplay: false } : { guildId };
  const [row] = await PlayHistory.find(filter, { _id: 0, playedAt: 1, title: 1 })
    .sort({ playedAt: -1 })
    .limit(1)
    .lean<{ playedAt: Date; title: string }[]>();
  return row ?? null;
}

/** When members last did anything in a server: a song (autoplay included), a command or a game. */
async function lastActivity(guildId: string): Promise<Date | null> {
  const [play, [event]] = await Promise.all([
    latestPlay(guildId, false),
    BotEvent.find({ guildId, kind: { $in: ["command", "game"] as BotEventKind[] } }, "ts -_id")
      .sort({ ts: -1 })
      .limit(1)
      .lean<{ ts: Date }[]>()
  ]);
  const times = [play?.playedAt, event?.ts].filter((d): d is Date => Boolean(d)).map((d) => new Date(d).getTime());
  return times.length ? new Date(Math.max(...times)) : null;
}

/** One pass: invite back every server that played once and stopped. Returns how many got the card. */
export async function sweepReturnNudges(client: Client, now = Date.now()): Promise<number> {
  if (!isPrimary || !DatabaseService.getInstance().isConnected()) return 0;
  const { firstPlayAfter, firstPlayBefore } = returnNudgeWindow(now);
  const rows = await GuildAcquisition.find({
    firstPlayAt: { $gte: firstPlayAfter, $lte: firstPlayBefore },
    leftAt: { $exists: false },
    returnNudgeAt: { $exists: false },
    backfilled: { $ne: true }
  }).lean<IGuildAcquisition[]>();

  let sent = 0;
  for (const row of rows) {
    if (sent >= MAX_PER_SWEEP) break;
    if (!returnNudgeEligible(row, null, now)) continue;
    const guild = client.guilds.cache.get(row.guildId);
    if (!guild) continue;
    if (!returnNudgeEligible(row, await lastActivity(row.guildId), now)) continue;
    const song = (await latestPlay(row.guildId, true))?.title ?? null;
    const posted = await postOnce(guild, row, {
      claimField: "returnNudgeAt",
      build: (withClip) => buildReturnNudge(song, withClip),
      gaEvent: "return_nudge",
      label: "Return nudge"
    }, now);
    if (posted) sent++;
  }
  return sent;
}

/** Servers that said no to extra bot posts: the now-playing card or tips turned off. */
const REDIS_TIMEOUT_MS = 2000;

/** The ended player card asked "How did it sound?" here within the last day (Redis down: assume not). */
async function sessionAskedToday(guildId: string): Promise<boolean> {
  const ttl = await withTimeout(Promise.resolve().then(() => getRedis().ttl(sessionAskKey(guildId))), REDIS_TIMEOUT_MS, -2);
  return sessionAskedRecently(ttl);
}

async function quietServer(guildId: string): Promise<boolean> {
  const settings = await GuildSettingsService.getInstance()
    .getSettings(guildId)
    .catch(() => null);
  return !settings || settings.announceNowPlaying === false || settings.tips === false;
}

/** One pass: ask every eligible server what it would add or change. Returns how many got the card. */
export async function sweepCheckins(client: Client, now = Date.now()): Promise<number> {
  if (!isPrimary || !DatabaseService.getInstance().isConnected()) return 0;
  const { joinedAfter, joinedBefore } = checkinWindow(now);
  const rows = await GuildAcquisition.find({
    joinedAt: { $gte: joinedAfter, $lte: joinedBefore },
    firstPlayAt: { $exists: true },
    leftAt: { $exists: false },
    checkinAt: { $exists: false },
    backfilled: { $ne: true }
  }).lean<IGuildAcquisition[]>();

  let sent = 0;
  for (const row of rows) {
    if (sent >= MAX_PER_SWEEP) break;
    if (!checkinEligible(row, now)) continue;
    const guild = client.guilds.cache.get(row.guildId);
    // Never two 👍/👎 questions the same day: the next hourly sweep tries again.
    if (!guild || (await quietServer(row.guildId)) || (await sessionAskedToday(row.guildId))) continue;
    const posted = await postOnce(guild, row, {
      claimField: "checkinAt",
      build: () => buildCheckinCard(),
      gaEvent: "checkin_card",
      label: "Day-3 check-in",
      ttlMs: CHECKIN_POST_TTL_MS
    }, now);
    if (!posted) continue;
    sent++;
    void withTimeout(
      Promise.resolve().then(() => getRedis().set(checkinRecentKey(row.guildId), "1", "EX", FEEDBACK_ASK_GAP_S)),
      REDIS_TIMEOUT_MS,
      null
    );
    TelemetryService.getInstance().record(feedbackEvent({ guildId: row.guildId, source: "checkin", event: "asked" }));
  }
  return sent;
}

/** Primary ready: first sweep after 5 minutes, then hourly. Never throws. */
export function startActivationNudges(client: Client): void {
  if (!isPrimary || started) return;
  started = true;
  const tick = () => {
    void sweepActivationNudges(client).catch((error) => console.warn("[Growth] Activation sweep failed:", (error as Error)?.message ?? error));
    // The check-in reads the return nudges this sweep just posted, so it never lands on the same day.
    void sweepReturnNudges(client)
      .catch((error) => console.warn("[Growth] Return sweep failed:", (error as Error)?.message ?? error))
      .then(() => sweepCheckins(client))
      .catch((error) => console.warn("[Growth] Check-in sweep failed:", (error as Error)?.message ?? error));
  };
  setTimeout(tick, FIRST_SWEEP_MS).unref();
  setInterval(tick, SWEEP_MS).unref();
  console.log("[Growth] Activation nudges on: hourly, servers quiet 24-72 h after joining or 48-96 h after one session; day-3 check-ins");
}
