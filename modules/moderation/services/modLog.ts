import type { Guild, GuildTextBasedChannel } from "discord.js";
import { localeForGuild } from "../../../utils/guildLocale";
import { i18n, runWithLocale } from "../../../utils/i18n";
import { caseCard, NO_MENTIONS, V2 } from "./cards";
import { type CaseRecord, updateCase } from "./cases";
import type { ModerationSettings } from "./config";
import { botMember, discordError, missingChannelPermissions } from "./guards";

/**
 * The mod-log channel: every case is posted there, in the server's language
 * (everyone on the staff reads the same post), and the post is edited when
 * the case's reason changes or a warning is voided.
 */

/** The configured mod-log channel if it still exists and takes messages. */
function logChannel(guild: Guild, settings: ModerationSettings): GuildTextBasedChannel | null {
  if (!settings.logChannelId) return null;
  const channel = guild.channels.cache.get(settings.logChannelId);
  return channel?.isTextBased() ? channel : null;
}

/**
 * Posts the case to the mod log. Returns the problem to show the moderator
 * (in their own language) when it could not, or null when it was posted or
 * there is no mod log.
 */
export async function postCase(guild: Guild, settings: ModerationSettings, entry: CaseRecord): Promise<string | null> {
  if (!settings.logChannelId) return null;
  const channel = logChannel(guild, settings);
  if (!channel) return i18n.__("moderation.refuse.logChannelType");
  const missing = missingChannelPermissions(await botMember(guild), channel);
  if (missing.length) {
    return i18n.__mf("moderation.refuse.logChannelPermissions", { channel: `<#${channel.id}>`, permissions: missing.join(", ") });
  }
  try {
    const locale = await localeForGuild(guild);
    const message = await channel.send({ components: [runWithLocale(locale, () => caseCard(entry))], flags: V2, allowedMentions: NO_MENTIONS });
    await updateCase(guild.id, entry.number, { logChannelId: channel.id, logMessageId: message.id }).catch((error) =>
      console.warn(`[Moderation] Could not save the log post of case #${entry.number}:`, discordError(error))
    );
    return null;
  } catch (error) {
    console.warn(`[Moderation] Mod-log post failed in ${guild.id}:`, discordError(error));
    return discordError(error);
  }
}

/** Re-renders the case's mod-log post after an edit. Quiet when the post is gone. */
export async function refreshLoggedCase(guild: Guild, entry: CaseRecord): Promise<void> {
  if (!entry.logChannelId || !entry.logMessageId) return;
  const channel = guild.channels.cache.get(entry.logChannelId);
  if (!channel?.isTextBased()) return;
  try {
    const locale = await localeForGuild(guild);
    await channel.messages.edit(entry.logMessageId, { components: [runWithLocale(locale, () => caseCard(entry))], allowedMentions: NO_MENTIONS });
  } catch (error) {
    console.warn(`[Moderation] Could not edit the log post of case #${entry.number}:`, discordError(error));
  }
}

/** A plain notice in the mod log (an automatic unban that failed); quiet when it cannot post. */
export async function postNotice(guild: Guild, settings: ModerationSettings, text: string): Promise<void> {
  const channel = logChannel(guild, settings);
  if (!channel) return;
  if (missingChannelPermissions(await botMember(guild), channel).length) return;
  await channel.send({ content: text, allowedMentions: NO_MENTIONS }).catch((error) => console.warn(`[Moderation] Mod-log notice failed in ${guild.id}:`, discordError(error)));
}
