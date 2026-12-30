import { GuildMember, PermissionFlagsBits, VoiceBasedChannel } from "discord.js";
import { i18n } from "./i18n";

/** Whether the bot can play in a voice channel, and how that is said when it can't. */

/** What the bot needs in a voice channel to play there, by the names Discord's channel settings use. */
const VOICE_PERMISSIONS = [
  ["View Channel", PermissionFlagsBits.ViewChannel],
  ["Connect", PermissionFlagsBits.Connect],
  ["Speak", PermissionFlagsBits.Speak]
] as const;

/** The voice permissions `perms` lacks (all of them when the bot's permissions there are unknown). */
function missingVoicePermissions(perms: { has(flag: bigint): boolean } | null | undefined): string[] {
  return VOICE_PERMISSIONS.filter(([, flag]) => !perms?.has(flag)).map(([name]) => name);
}

/** `voiceBarriers` of a channel at its user limit. */
export const CHANNEL_FULL = "Full";

/**
 * What keeps the bot out of a voice channel, empty when it can play there:
 * the permissions it lacks, or CHANNEL_FULL. Only Move Members gets past a
 * user limit; without it Discord leaves the join unanswered and the command
 * waits until voice times out (up to 120 s) before it says anything.
 */
export function voiceBarriers(channel: VoiceBasedChannel, me: GuildMember | null | undefined): string[] {
  const perms = me ? channel.permissionsFor(me) : null;
  const missing = missingVoicePermissions(perms);
  if (missing.length || !me) return missing;
  const full = channel.userLimit > 0 && channel.members.size >= channel.userLimit && !channel.members.has(me.id);
  return full && !perms?.has(PermissionFlagsBits.MoveMembers) ? [CHANNEL_FULL] : [];
}

/** The names of `VOICE_PERMISSIONS` as Discord's channel settings show them in each language. */
const VOICE_PERMISSION_KEYS: Record<string, string> = {
  "View Channel": "play.voicePermission.view",
  Connect: "play.voicePermission.connect",
  Speak: "play.voicePermission.speak"
};

/** Missing voice permissions (`missingVoicePermissions`) as people read them: "View Channel, Connect". */
export function permissionNames(missing: readonly string[]): string {
  return missing.map((name) => i18n.__(VOICE_PERMISSION_KEYS[name])).join(", ");
}

/** "I can't get into <channel>", saying why (`voiceBarriers`). */
export function cantJoinMessage(channel: string, missing: readonly string[]): string {
  if (missing.includes(CHANNEL_FULL)) return `🔒 ${i18n.__mf("play.channelFull", { channel })}`;
  return `🔒 ${i18n.__mf("play.cantJoinMissing", { channel, permissions: permissionNames(missing) })}`;
}

/**
 * How a server fixes a `cantJoin`, as a Discord subtext line: most servers
 * that met it (12-13, 12-14) were new and got their first song only after
 * finding the fix themselves. For answers in Discord only. Starts on a line
 * of its own; empty for a full channel, whose message already says it.
 * `bot` is who to let in: another bot of the fleet needs its own permission.
 */
export function cantJoinHint(missing: readonly string[], bot = "Bypass"): string {
  const fix = cantJoinFix(missing, bot);
  return fix && `\n-# 💡 ${fix}`;
}

/** The words of `cantJoinHint`, for the dashboard's plain text. */
export function cantJoinFix(missing: readonly string[], bot: string): string {
  return missing.includes(CHANNEL_FULL) ? "" : i18n.__mf("play.cantJoinHint", { bot });
}

/** What Discord sends as the name of a channel the bot may not view. */
const HIDDEN_CHANNEL_NAME = "___hidden___";

/** A channel by name, for text outside Discord (where a mention shows as digits). */
export function plainChannelName(name: string): string {
  return name === HIDDEN_CHANNEL_NAME ? i18n.__("common.voiceChannel") : `#${name}`;
}
