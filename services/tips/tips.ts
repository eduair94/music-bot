import type { GuildQueue } from "discord-player";
import {
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  PermissionFlagsBits,
  type SendableChannels
} from "discord.js";
import { clipForFeature, type TipFeature } from "../../shared/clips";
import { getRedis } from "../../shared/services/redis";
import type { BotEvent, IGuildSettings } from "../../shared/types";
import { mention } from "../../structs/commandRegistry";
import { type ComponentInteraction, registerComponentHandler } from "../../structs/componentRouter";
import { localeForGuild } from "../../utils/guildLocale";
import { type BotLocale, i18n, runWithLocale } from "../../utils/i18n";
import { addClip, sendWithClipFallback } from "../clipMedia";
import { scheduleDelete } from "../expiringPosts";
import type { QueueMetadata } from "../discordPlayer";
import { withTimeout } from "../growth/logic";
import { claimSessionPost, hasSessionPost, releaseSessionPost, writableChannel } from "../growth/nudge";
import { sessionSongCount } from "../session/log";
import { GuildSettingsService } from "../guildSettings";
import { TelemetryService } from "../telemetry";
import { guildEvent } from "../telemetry/events";
import { type FeatureRedis, readFeatureUse } from "./featureUse";
import {
  pickTipFeature,
  sessionCrowd,
  TIP_COOLDOWN_S,
  TIP_SONG,
  TIP_PENDING_S,
  TIP_TTL_MS,
  tipCooldownKey,
  tipCountKey,
  tipEligible,
  tipPendingKey
} from "./logic";

/**
 * "Did you know?" tips: on the 3rd song of a session, one card with the clip
 * of a feature this server hasn't used in 30 days (rules in ./logic.ts);
 * when two or more members picked the songs, /party votes come first.
 * Fire-and-forget from playerStart; never pings; deletes itself after
 * 10 minutes; "Turn off tips" works for members with Manage Server.
 */

const TIMEOUT_MS = 2000;

/** The Redis calls a tip makes (featureUse's plus the cooldown, count and pending keys). */
export interface TipRedis extends FeatureRedis {
  set(key: string, value: string, ...args: (string | number)[]): Promise<string | null>;
  hincrby(key: string, field: string, by: number): Promise<number>;
  del(key: string): Promise<number>;
}

export interface TipDeps {
  redis: TipRedis;
  settings: (guildId: string) => Promise<Partial<IGuildSettings> | null>;
  now: () => number;
  channel: (queue: GuildQueue) => Pick<SendableChannels, "send"> | null;
  record: (event: BotEvent) => void;
  locale: (queue: GuildQueue) => Promise<BotLocale>;
}

/** The real services for whatever a caller (a test) did not pass. */
function resolveDeps(o: Partial<TipDeps>): TipDeps {
  return {
    redis: o.redis ?? (getRedis() as unknown as TipRedis),
    settings: o.settings ?? ((guildId) => GuildSettingsService.getInstance().getSettings(guildId)),
    now: o.now ?? Date.now,
    // The clip is media: without Embed Links the card would post bare or be refused.
    channel: o.channel ?? ((queue) => writableChannel(queue, [PermissionFlagsBits.EmbedLinks]) as Pick<SendableChannels, "send"> | null),
    record: o.record ?? ((event) => TelemetryService.getInstance().record(event)),
    locale: o.locale ?? ((queue) => localeForGuild(queue.guild))
  };
}

/** The command each tip invites the server to try. */
const TRY: Record<TipFeature, () => string> = {
  lyrics: () => mention("lyrics"),
  radio: () => mention("radio"),
  guess: () => mention("guess", "start"),
  panel: () => mention("nowplaying"),
  party: () => mention("party", "vote")
};

export function buildTip(feature: TipFeature, withClip = true): ContainerBuilder {
  const container = new ContainerBuilder()
    .setAccentColor(0xf8aa2a)
    .addTextDisplayComponents((t) =>
      t.setContent(`### 💡 ${i18n.__("tips.title")}\n${i18n.__mf(`tips.body.${feature}`, { command: TRY[feature]() })}`)
    );
  const clip = clipForFeature(feature);
  if (withClip && clip) addClip(container, clip);
  return container.addActionRowComponents((row) =>
    row.setComponents(new ButtonBuilder().setCustomId("tips:off").setLabel(i18n.__("tips.off")).setStyle(ButtonStyle.Secondary))
  );
}

/** Parses `tips:count:<id>` (feature → times shown), ignoring junk. */
function shownCounts(raw: Record<string, string> | null): Partial<Record<TipFeature, number>> {
  const out: Partial<Record<TipFeature, number>> = {};
  for (const [field, value] of Object.entries(raw ?? {})) {
    const n = Number(value);
    if (Number.isFinite(n)) out[field as TipFeature] = n;
  }
  return out;
}

/** playerStart, after the session log noted the song. Returns whether a tip was posted. Never throws. */
export async function maybeTip(queue: GuildQueue, overrides: Partial<TipDeps> = {}): Promise<boolean> {
  const guild = queue.guild;
  try {
    const metadata = (queue.metadata || {}) as QueueMetadata;
    const session = { sessionTrack: sessionSongCount(guild.id), guessGame: Boolean(metadata.guessGame), sessionPosted: hasSessionPost(guild.id) };
    // Session rules first: most songs are not the 3rd, and those never touch Redis or Mongo.
    if (!tipEligible({ ...session, announceNowPlaying: true, tipsSetting: undefined })) return false;

    const deps = resolveDeps(overrides);
    const settings = await withTimeout(deps.settings(guild.id), TIMEOUT_MS, null);
    if (!settings || !tipEligible({ ...session, announceNowPlaying: settings.announceNowPlaying !== false, tipsSetting: settings.tips })) {
      return false;
    }

    const [lastUsed, shownRaw] = await Promise.all([
      readFeatureUse(guild.id, { redis: deps.redis }),
      withTimeout(deps.redis.hgetall(tipCountKey(guild.id)), TIMEOUT_MS, null)
    ]);
    const now = deps.now();
    const crowd = sessionCrowd([queue.currentTrack, ...(queue.history?.tracks?.toArray() ?? [])]);
    const feature = pickTipFeature({ lastUsed, shown: shownCounts(shownRaw), now, crowd });
    if (!feature) return false;

    const channel = deps.channel(queue);
    if (!channel) return false;
    // The awaits above leave room for /stop, a disconnect or the queue running out: that session is over.
    if (queue.deleted || sessionSongCount(guild.id) !== TIP_SONG) return false;

    // Spend the server's 3-day slot (shared by every Bypass instance) only once we know we can post.
    const cooldownKey = tipCooldownKey(guild.id);
    const slot = await withTimeout(deps.redis.set(cooldownKey, String(now), "EX", TIP_COOLDOWN_S, "NX"), TIMEOUT_MS, null);
    if (slot !== "OK") return false;
    if (!claimSessionPost(guild.id)) {
      await withTimeout(deps.redis.del(cooldownKey), TIMEOUT_MS, 0);
      return false;
    }

    let sent: Awaited<ReturnType<typeof sendWithClipFallback>>;
    try {
      const locale = await deps.locale(queue);
      sent = await sendWithClipFallback(channel, (withClip) => runWithLocale(locale, () => buildTip(feature, withClip)));
    } catch (error) {
      // Nothing was posted: give back the server's slot and the session's extra post.
      releaseSessionPost(guild.id);
      await withTimeout(deps.redis.del(cooldownKey), TIMEOUT_MS, 0);
      throw error;
    }
    void scheduleDelete(sent, TIP_TTL_MS);

    await Promise.all([
      withTimeout(deps.redis.hincrby(tipCountKey(guild.id), feature, 1), TIMEOUT_MS, 0),
      withTimeout(deps.redis.set(tipPendingKey(guild.id, feature), String(now), "EX", TIP_PENDING_S), TIMEOUT_MS, null)
    ]);
    deps.record(guildEvent({ guildId: guild.id, event: "tip_shown", name: guild.name, memberCount: guild.memberCount, feature }));
    console.log(`[Tips] ${feature} tip posted in ${guild.name} (${guild.id})`);
    return true;
  } catch (error) {
    console.warn(`[Tips] Tip failed for ${guild.id}:`, (error as Error)?.message ?? error);
    return false;
  }
}

/** "Turn off tips": anyone sees the button, only Manage Server can use it. */
export async function handleTipsComponent(
  interaction: ComponentInteraction,
  args: string[],
  deps: { updateSettings?: (guildId: string, updates: Partial<IGuildSettings>) => Promise<unknown> } = {}
): Promise<unknown> {
  if (args[0] !== "off" || !interaction.isButton() || !interaction.guildId) return;
  const reply = (content: string) => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    return reply(`🔒 ${i18n.__("tips.offNoPermission")}`);
  }
  const update = deps.updateSettings ?? ((guildId, updates) => GuildSettingsService.getInstance().updateSettings(guildId, updates));
  await update(interaction.guildId, { tips: false });
  return reply(`✅ ${i18n.__mf("tips.offDone", { command: mention("settings") })}`);
}

registerComponentHandler("tips", (interaction, args) => handleTipsComponent(interaction, args));
