import type { GuildQueue } from "discord-player";
import { AttachmentBuilder, ContainerBuilder } from "discord.js";
import { announceLevelUps, type LevelUp, levelsOffButton, levelUpLine, postListenerNews } from "../../../services/levels/announce";
import { TelemetryService } from "../../../services/telemetry";
import { passEvent } from "../../../services/telemetry/events";
import { skinOfBadge } from "../../../shared/rewards";
import { commands } from "../../../structs/commandRegistry";
import { i18n } from "../../../utils/i18n";
import type { Earned } from "./progress";
import { renderBadge } from "./sheet";
import { badgeName, NO_MENTIONS, openButton, skinName, V2_FLAGS } from "./views";

/**
 * New badges are said in the music channel by the same rules as level-ups
 * (services/levels/announce.ts: one short-lived post per server every so
 * often, no pings, off with the level-ups setting). A finished task gets no
 * post: it shows on the player card (services/news.ts) and on the Pass.
 */

const MAX_PEOPLE = 5;
const MAX_NAMED = 3;

function badgeLine({ userId, badges }: Pick<Earned, "userId" | "badges">): string {
  const names = badges.slice(0, MAX_NAMED).map((id) => `**${badgeName(id)}**`).join(", ");
  const who = `<@${userId}>`;
  const line =
    badges.length > MAX_NAMED
      ? i18n.__mf("rewards.news.badgesMore", { who, badges: names, more: badges.length - MAX_NAMED })
      : i18n.__mf("rewards.news.badges", { who, badges: names });
  const skins = badges.map(skinOfBadge).filter((skin) => skin !== null);
  return skins.length ? `🏅 ${line}\n-# 🎨 ${i18n.__mf("rewards.news.skins", { skins: skins.map(skinName).join(", ") })}` : `🏅 ${line}`;
}

/** The post: who got which badges, plus any level reached with the same minute. */
export async function buildBadgePost(earned: Array<Pick<Earned, "userId" | "badges">>, ups: LevelUp[] = []) {
  const art = earned[0].badges[0];
  const file = `${art}.png`;
  const lines = [...earned.slice(0, MAX_PEOPLE).map(badgeLine), ...ups.slice(0, MAX_PEOPLE).map(levelUpLine)];
  // The Pass answers on the main bot only; a fleet bot's post must not carry a dead button.
  const buttons = [...(commands.has("pass") ? [openButton("post")] : []), levelsOffButton()];
  const container = new ContainerBuilder()
    .setAccentColor(0xe8402a)
    .addSectionComponents((section) =>
      section
        .addTextDisplayComponents((t) => t.setContent(lines.join("\n")))
        .setThumbnailAccessory((thumb) => thumb.setURL(`attachment://${file}`).setDescription(badgeName(art)))
    )
    .addActionRowComponents((row) => row.setComponents(buttons));
  return {
    components: [container],
    files: [new AttachmentBuilder(await renderBadge(art), { name: file })],
    flags: V2_FLAGS,
    allowedMentions: NO_MENTIONS
  };
}

/** Tells the channel about badges and about levels reached with the XP of tasks. Never throws. */
export async function announceEarned(queue: GuildQueue, earned: Earned[]): Promise<void> {
  const withBadges = earned.filter((e) => e.badges.length);
  const ups = earned.flatMap(({ userId, levels }) =>
    levels && levels.to > levels.from
      ? [{ userId, name: queue.guild.members.cache.get(userId)?.displayName ?? "", from: levels.from, to: levels.to }]
      : []
  );
  if (!withBadges.length) {
    await announceLevelUps(queue, ups);
    return;
  }
  if (await postListenerNews(queue, () => buildBadgePost(withBadges, ups))) {
    TelemetryService.getInstance().record(passEvent({ event: "posted", guildId: queue.guild.id }));
  }
}
