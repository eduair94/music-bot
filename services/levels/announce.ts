import type { GuildQueue } from "discord-player";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type MessageCreateOptions,
  MessageFlags,
  PermissionFlagsBits,
  type SendableChannels
} from "discord.js";
import { getRedis } from "../../shared/services/redis";
import type { IGuildSettings } from "../../shared/types";
import { mention } from "../../structs/commandRegistry";
import { type ComponentInteraction, registerComponentHandler } from "../../structs/componentRouter";
import { localeForGuild } from "../../utils/guildLocale";
import { i18n, runWithLocale } from "../../utils/i18n";
import { scheduleDelete } from "../expiringPosts";
import { withTimeout } from "../growth/logic";
import { writableChannel } from "../growth/nudge";
import { GuildSettingsService } from "../guildSettings";
import { POSTER_LEVEL, tierForLevel } from "./logic";
import { posterEnabled } from "./poster";

/**
 * Level-ups are said once, briefly, in the music channel: one post per server
 * at most every ANNOUNCE_GAP_S, deleted after ANNOUNCE_TTL_MS, no pings. A
 * Manage Server button (or /settings behavior levelups:false) turns them off.
 */

export const ANNOUNCE_TTL_MS = 2 * 60_000;
const ANNOUNCE_GAP_S = 90;
const TIMEOUT_MS = 2000;

export interface LevelUp {
  userId: string;
  name: string;
  from: number;
  to: number;
}

/** One line per person: a new tier, the poster unlock, or a plain level. */
export function levelUpLine(up: LevelUp): string {
  const who = `<@${up.userId}>`;
  const tier = tierForLevel(up.to);
  const tierName = i18n.__(`levels.tier.${tier.id}`);
  if (posterEnabled() && up.from < POSTER_LEVEL && up.to >= POSTER_LEVEL) {
    return `🎨 ${i18n.__mf("levels.up.poster", { who, level: up.to, tier: tierName, command: mention("user", "poster") })}`;
  }
  if (tierForLevel(up.from).id !== tier.id) {
    return `🎟️ ${i18n.__mf("levels.up.tier", { who, level: up.to, tier: tierName })}`;
  }
  return `⬆️ ${i18n.__mf("levels.up.level", { who, level: up.to })}`;
}

export function buildLevelUpPost(ups: LevelUp[]) {
  const lines = ups.slice(0, 5).map(levelUpLine);
  lines.push(`-# ${i18n.__mf("levels.up.footer", { command: mention("user", "profile") })}`);
  return {
    content: lines.join("\n"),
    allowedMentions: { parse: [] as never[] },
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(levelsOffButton())
    ]
  };
}

/** Turns these posts off for the server (handleLevelsComponent). */
export function levelsOffButton(): ButtonBuilder {
  return new ButtonBuilder().setCustomId("levels:off").setLabel(i18n.__("levels.up.off")).setStyle(ButtonStyle.Secondary);
}

export interface AnnounceDeps {
  settings: (guildId: string) => Promise<Partial<IGuildSettings> | null>;
  claim: (guildId: string) => Promise<boolean>;
  channel: (queue: GuildQueue) => Pick<SendableChannels, "send"> | null;
}

function resolveDeps(o: Partial<AnnounceDeps>): AnnounceDeps {
  return {
    settings: o.settings ?? ((guildId) => GuildSettingsService.getInstance().getSettings(guildId)),
    claim:
      o.claim ??
      (async (guildId) =>
        (await withTimeout(getRedis().set(`levels:announce:${guildId}`, "1", "EX", ANNOUNCE_GAP_S, "NX"), TIMEOUT_MS, null)) === "OK"),
    channel: o.channel ?? ((queue) => writableChannel(queue) as Pick<SendableChannels, "send"> | null)
  };
}

/**
 * Posts something about the people listening (level-ups, the Pass's badges) by
 * the rules above. `build` runs in the server's language. Never throws;
 * returns whether something was posted.
 */
export async function postListenerNews(
  queue: GuildQueue,
  build: () => MessageCreateOptions | Promise<MessageCreateOptions>,
  overrides: Partial<AnnounceDeps> = {}
): Promise<boolean> {
  try {
    const deps = resolveDeps(overrides);
    const settings = await withTimeout(deps.settings(queue.guild.id), TIMEOUT_MS, null);
    if (settings?.levelUps === false) return false;
    const channel = deps.channel(queue);
    if (!channel || !(await deps.claim(queue.guild.id))) return false;
    const locale = await localeForGuild(queue.guild);
    const sent = await channel.send(await runWithLocale(locale, build));
    void scheduleDelete(sent, ANNOUNCE_TTL_MS);
    return true;
  } catch (error) {
    console.warn(`[Levels] Listener post failed in ${queue.guild.id}:`, (error as Error)?.message ?? error);
    return false;
  }
}

/** Posts the level-ups; returns whether something was posted. */
export async function announceLevelUps(queue: GuildQueue, ups: LevelUp[], overrides: Partial<AnnounceDeps> = {}): Promise<boolean> {
  return ups.length > 0 && postListenerNews(queue, () => buildLevelUpPost(ups), overrides);
}

/** "Turn off level-ups": anyone sees the button, only Manage Server can use it. */
export async function handleLevelsComponent(
  interaction: ComponentInteraction,
  args: string[],
  deps: { updateSettings?: (guildId: string, updates: Partial<IGuildSettings>) => Promise<unknown> } = {}
): Promise<unknown> {
  if (args[0] !== "off" || !interaction.isButton() || !interaction.guildId) return;
  const reply = (content: string) => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    return reply(`🔒 ${i18n.__("levels.up.offNoPermission")}`);
  }
  const update = deps.updateSettings ?? ((guildId, updates) => GuildSettingsService.getInstance().updateSettings(guildId, updates));
  await update(interaction.guildId, { levelUps: false });
  return reply(`✅ ${i18n.__mf("levels.up.offDone", { command: mention("settings") })}`);
}

registerComponentHandler("levels", (interaction, args) => handleLevelsComponent(interaction, args));
