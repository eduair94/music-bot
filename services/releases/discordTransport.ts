import {
  DiscordAPIError,
  MessageFlags,
  PermissionFlagsBits,
  TextDisplayBuilder,
  type Client,
  type GuildBasedChannel,
  type GuildMember,
  type SendableChannels
} from "discord.js";
import type { FeedErrorCode } from "../../shared/releases";
import { runWithLocale, toBotLocale, type BotLocale } from "../../utils/i18n";
import { buildReleaseCard } from "./card";
import type { ChannelResult, DmResult, ReleaseTransport } from "./notifier";
import type { PushSender } from "./push";

const V2 = MessageFlags.IsComponentsV2;

/** Why the bot can't post release cards in this channel, or null when it can. */
export function feedPermissionProblem(channel: GuildBasedChannel | null, me: GuildMember | null): FeedErrorCode | null {
  if (!channel) return "channel_gone";
  if (!me) return "bot_not_in_guild";
  if (!channel.isTextBased()) return "channel_gone";
  const perms = channel.permissionsFor(me);
  if (!perms?.has(PermissionFlagsBits.ViewChannel)) return "missing_access";
  if (!perms.has(PermissionFlagsBits.SendMessages)) return "missing_send";
  if (!perms.has(PermissionFlagsBits.EmbedLinks)) return "missing_embed";
  return null;
}

function apiCode(error: unknown): number | null {
  return error instanceof DiscordAPIError && typeof error.code === "number" ? error.code : null;
}

export function createDiscordTransport(
  client: Client,
  deps: { push: PushSender | null; guildLocale: (guildId: string) => Promise<BotLocale> }
): ReleaseTransport {
  return {
    async sendDM(userId, releases, locale): Promise<DmResult> {
      try {
        await runWithLocale(toBotLocale(locale) ?? "en", async () => {
          const card = buildReleaseCard(releases, { surface: "dm", now: new Date() });
          await client.users.send(userId, { components: [card], flags: V2, allowedMentions: { parse: [] } } as any);
        });
        return "sent";
      } catch (error) {
        const code = apiCode(error);
        // 50007: the user closed DMs (or shares no server with the bot); 10013: unknown user.
        if (code === 50007 || code === 10013) return "blocked";
        console.warn(`[Releases] DM to ${userId} failed:`, (error as Error)?.message ?? error);
        return "failed";
      }
    },

    async sendChannel(feed, releases): Promise<ChannelResult> {
      const guild = client.guilds.cache.get(feed.guildId);
      if (!guild) return "bot_not_in_guild";
      if (!feed.channelId) return "channel_gone";
      const channel = guild.channels.cache.get(feed.channelId) ?? (await guild.channels.fetch(feed.channelId).catch(() => null));
      const problem = feedPermissionProblem(channel, guild.members.me);
      if (problem) return problem;
      try {
        const locale = await deps.guildLocale(feed.guildId);
        await runWithLocale(locale, async () => {
          const components: unknown[] = [];
          if (feed.roleId) components.push(new TextDisplayBuilder().setContent(`<@&${feed.roleId}>`));
          components.push(buildReleaseCard(releases, { surface: "channel", now: new Date(), guildId: feed.guildId }));
          await (channel as SendableChannels).send({
            components,
            flags: V2,
            allowedMentions: feed.roleId ? { roles: [feed.roleId] } : { parse: [] }
          } as any);
        });
        return "sent";
      } catch (error) {
        switch (apiCode(error)) {
          case 50001:
            return "missing_access";
          case 50013:
            return "missing_send";
          case 10003:
            return "channel_gone";
          default:
            console.warn(`[Releases] Post to ${feed.channelId} failed:`, (error as Error)?.message ?? error);
            return "failed";
        }
      }
    },

    async sendPush(sub, payload) {
      return deps.push ? deps.push(sub, payload) : "failed";
    }
  };
}
