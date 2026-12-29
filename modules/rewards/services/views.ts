import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  SeparatorSpacingSize,
  StringSelectMenuBuilder,
  type User
} from "discord.js";
import { ideaButton, reportButton } from "../../../services/feedback/open";
import { rewardDb } from "../../../services/levels/awards";
import { formatNumber } from "../../../services/levels/view";
import { referralRef, trackedInviteUrl } from "../../../shared/growth";
import { SITE_URL } from "../../../shared/links";
import { type BadgeState, closestBadge, type EventKind, SKIN_BADGES, SKIN_IDS, shownProgress, type SkinId, skinOfBadge, skinUnlocked, type TaskState } from "../../../shared/rewards";
import { markSeen, type Pass, readPass } from "../../../shared/rewardsRead";
import { mention } from "../../../structs/commandRegistry";
import { i18n } from "../../../utils/i18n";
import { weekRankOf, weekTop } from "./progress";
import { type RackSkin, renderBadgeSheet, renderSkinRack } from "./sheet";

/**
 * The Pass as Discord shows it: five tabs on one private message. Every
 * custom id starts with `rewards:` (services/components.ts answers them).
 */

export const NAMESPACE = "rewards";
export const TABS = ["tasks", "badges", "skins", "ranking", "invite"] as const;
export type Tab = (typeof TABS)[number];

const TAB_EMOJI: Record<Tab, string> = { tasks: "🎟️", badges: "🏅", skins: "🎨", ranking: "🏆", invite: "🤝" };
const EVENT_EMOJI: Record<EventKind, string> = { encore: "🎆", weekend: "🎪" };
const ACCENT = 0xe8402a;
const RANKING_ROWS = 10;
/** The select's value for "the usual art". */
export const USUAL_ART = "usual";

export interface Built {
  components: ContainerBuilder[];
  files: AttachmentBuilder[];
}

export const V2_FLAGS = MessageFlags.IsComponentsV2 as const;
export const NO_MENTIONS = { parse: [] as never[] };

export const badgeName = (id: string) => i18n.__(`rewards.badge.${id}.name`);
export const badgeHow = (id: string) => i18n.__(`rewards.badge.${id}.how`);
export const skinName = (id: SkinId) => i18n.__(`rewards.skin.${id}`);

export function taskText(task: { metric: string; target: number }): string {
  return i18n.__mf(`rewards.task.${task.metric}`, { n: task.target });
}

const when = (ms: number, style = "R") => `<t:${Math.floor(ms / 1000)}:${style}>`;

const BLOCKS = 10;
function blocks(value: number, target: number): string {
  // A started task never looks empty, an unfinished one never looks full.
  const filled = value <= 0 ? 0 : value >= target ? BLOCKS : Math.min(BLOCKS - 1, Math.max(1, Math.floor((value / target) * BLOCKS)));
  return "▰".repeat(filled) + "▱".repeat(BLOCKS - filled);
}

function taskLine(task: TaskState): string {
  if (task.done) return `✅ ~~${taskText(task)}~~`;
  return `◻️ **${taskText(task)}** · +${task.xp} XP\n-# ${blocks(task.value, task.target)} ${formatNumber(task.value)} / ${formatNumber(task.target)}`;
}

function nav(active: Tab): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    TABS.map((tab) =>
      new ButtonBuilder()
        .setCustomId(`${NAMESPACE}:tab:${tab}`)
        .setEmoji(TAB_EMOJI[tab])
        .setLabel(i18n.__(`rewards.tab.${tab}`))
        .setStyle(tab === active ? ButtonStyle.Primary : ButtonStyle.Secondary)
        .setDisabled(tab === active)
    )
  );
}

const card = () => new ContainerBuilder().setAccentColor(ACCENT);
const text = (container: ContainerBuilder, content: string) => container.addTextDisplayComponents((t) => t.setContent(content));
const line = (container: ContainerBuilder) => container.addSeparatorComponents((s) => s.setDivider(true).setSpacing(SeparatorSpacingSize.Small));

function eventText(pass: Pass): string {
  const { event, next } = pass;
  if (!event) return `-# 📅 ${i18n.__mf("rewards.event.next", { name: i18n.__(`rewards.event.${next.kind}.name`), when: when(next.startsAt) })}`;
  const skin = skinOfBadge(event.badge);
  return [
    `### ${EVENT_EMOJI[event.kind]} ${i18n.__(`rewards.event.${event.kind}.name`)}`,
    `-# ${i18n.__mf("rewards.event.ends", { when: when(event.endsAt) })}`,
    taskLine(event.task),
    `-# 🏅 ${badgeName(event.badge)}${skin ? ` · 🎨 ${skinName(skin)}` : ""}`
  ].join("\n");
}

function progressText(badge: BadgeState): string {
  const { value, target } = shownProgress(badge);
  return `${formatNumber(value)} / ${formatNumber(target)}`;
}

function closestText(states: BadgeState[]): string | null {
  const badge = closestBadge(states);
  if (!badge) return null;
  return `🏅 ${i18n.__mf("rewards.closest", { badge: badgeName(badge.id), how: badgeHow(badge.id) })}\n-# ${blocks(badge.value, badge.target)} ${progressText(badge)}`;
}

function tasksTab(pass: Pass): Built {
  const container = text(card(), `## 🎟️ ${i18n.__("rewards.title")}`);
  if (pass.event) line(text(container, eventText(pass)));
  text(container, `### ${i18n.__("rewards.today")}\n-# ${i18n.__mf("rewards.changes", { when: when(pass.dailyEndsAt) })}\n${pass.daily.map(taskLine).join("\n")}`);
  line(container);
  text(container, `### ${i18n.__("rewards.thisWeek")}\n-# ${i18n.__mf("rewards.changes", { when: when(pass.weeklyEndsAt) })}\n${pass.weekly.map(taskLine).join("\n")}`);
  line(container);
  const closest = closestText(pass.badges);
  if (closest) text(container, closest);
  text(container, `-# ${i18n.__("rewards.sameForAll")}${pass.event ? "" : `\n${eventText(pass)}`}`);
  container.addActionRowComponents(nav("tasks")).addActionRowComponents((row) => row.setComponents(ideaButton("pass"), reportButton("pass")));
  return { components: [container], files: [] };
}

const SHEET = "badges.webp";
const RACK = "skins.webp";

function sheetOf(pass: Pass, name: string): Promise<Buffer> {
  return renderBadgeSheet({
    title: name,
    note: i18n.__mf("rewards.badges.count", { have: pass.badges.filter((b) => b.owned).length, all: pass.badges.length }),
    footer: "bypassmusicbot.com",
    badges: pass.badges.map((b) => ({ ...b, name: badgeName(b.id), progress: progressText(b) }))
  });
}

async function badgesTab(pass: Pass, name: string): Promise<Built> {
  const container = text(card(), `## 🏅 ${i18n.__("rewards.tab.badges")}`);
  if (pass.fresh.length) text(container, `✨ ${i18n.__mf("rewards.badges.fresh", { badges: pass.fresh.map((id) => `**${badgeName(id)}**`).join(", ") })}`);
  container.addMediaGalleryComponents((g) => g.addItems((item) => item.setURL(`attachment://${SHEET}`).setDescription(i18n.__("rewards.badges.alt"))));
  const missing = pass.badges.filter((b) => !b.owned);
  const nearest = [...missing].sort((a, b) => b.value / b.target - a.value / a.target).slice(0, 5);
  if (nearest.length) {
    text(container, `**${i18n.__("rewards.badges.upNext")}**\n${nearest.map((b) => `${badgeName(b.id)}: ${badgeHow(b.id)}`).join("\n")}`);
  }
  container.addActionRowComponents((row) =>
    row.setComponents(
      new ButtonBuilder()
        .setCustomId(`${NAMESPACE}:show`)
        .setEmoji("📣")
        .setLabel(i18n.__("rewards.badges.show"))
        .setStyle(ButtonStyle.Success)
        .setDisabled(!pass.badges.some((b) => b.owned))
    )
  );
  return { components: [container.addActionRowComponents(nav("badges"))], files: [new AttachmentBuilder(await sheetOf(pass, name), { name: SHEET })] };
}

/** The badge sheet posted for everyone, with a way for them to open their own. */
export async function publicSheet(user: User, name: string): Promise<Built> {
  const pass = await readPass(rewardDb, user.id);
  const container = text(card(), `🏅 ${i18n.__mf("rewards.badges.shown", { user: `<@${user.id}>` })}`)
    .addMediaGalleryComponents((g) => g.addItems((item) => item.setURL(`attachment://${SHEET}`).setDescription(i18n.__("rewards.badges.alt"))))
    .addActionRowComponents((row) => row.setComponents(openButton("sheet")));
  return { components: [container], files: [new AttachmentBuilder(await sheetOf(pass, name), { name: SHEET })] };
}

/** "See my pass": opens the presser's own, privately. `from` says where it was pressed. */
export function openButton(from: "post" | "sheet"): ButtonBuilder {
  return new ButtonBuilder().setCustomId(`${NAMESPACE}:open:${from}`).setEmoji("🎟️").setLabel(i18n.__("rewards.open")).setStyle(ButtonStyle.Primary);
}

async function skinsTab(pass: Pass): Promise<Built> {
  const owned = pass.badges.filter((b) => b.owned).map((b) => b.id);
  const skins: RackSkin[] = SKIN_IDS.map((id) => {
    const unlocked = skinUnlocked(id, owned);
    const inUse = pass.skin === id;
    return {
      id,
      name: skinName(id),
      unlocked,
      inUse,
      note: inUse ? i18n.__("rewards.skins.inUse") : unlocked ? i18n.__("rewards.skins.yours") : badgeHow(SKIN_BADGES[id])
    };
  });
  const have = skins.filter((s) => s.unlocked);
  const png = await renderSkinRack({
    title: i18n.__("rewards.skins.title"),
    note: i18n.__mf("rewards.badges.count", { have: have.length, all: skins.length }),
    footer: "bypassmusicbot.com",
    skins
  });
  const container = text(card(), `## 🎨 ${i18n.__("rewards.skins.title")}\n${i18n.__mf("rewards.skins.about", { command: mention("user", "profile") })}`);
  container.addMediaGalleryComponents((g) => g.addItems((item) => item.setURL(`attachment://${RACK}`).setDescription(i18n.__("rewards.skins.alt"))));
  if (have.length) {
    container.addActionRowComponents((row) =>
      row.setComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`${NAMESPACE}:skin`)
          .setPlaceholder(i18n.__("rewards.skins.pick"))
          .addOptions([
            { label: i18n.__("rewards.skins.usual"), description: i18n.__("rewards.skins.usualAbout"), value: USUAL_ART, default: pass.skin === null },
            ...have.map((s) => ({ label: s.name, value: s.id, default: s.inUse }))
          ])
      )
    );
  }
  return { components: [container.addActionRowComponents(nav("skins"))], files: [new AttachmentBuilder(png, { name: RACK })] };
}

const MEDALS = ["🥇", "🥈", "🥉"];

async function rankingTab(pass: Pass, userId: string, guildId: string | null): Promise<Built> {
  const container = text(card(), `## 🏆 ${i18n.__("rewards.ranking.title")}\n-# ${i18n.__mf("rewards.ranking.about", { when: when(pass.weeklyEndsAt) })}`);
  if (guildId) {
    const [top, own] = await Promise.all([weekTop(guildId, RANKING_ROWS), weekRankOf(guildId, userId)]);
    const rows = top.map((r, i) => `${MEDALS[i] ?? `**${i + 1}.**`} <@${r.userId}> · ${i18n.__mf("rewards.ranking.points", { n: formatNumber(r.value) })}`);
    text(container, rows.length ? rows.join("\n") : i18n.__mf("rewards.ranking.empty", { command: mention("play") }));
    if (own && own.rank > top.length) text(container, i18n.__mf("rewards.ranking.you", { rank: formatNumber(own.rank), n: formatNumber(own.value) }));
    // The gap to the next place, when there is one to catch.
    const above = own && own.rank > 1 && own.rank <= top.length ? top[own.rank - 2] : null;
    if (above && above.userId !== userId) {
      text(container, `-# ${i18n.__mf("rewards.ranking.gap", { n: formatNumber(above.value - own!.value + 1) })}`);
    }
  }
  if (pass.week) text(container, `-# 🌍 ${i18n.__mf("rewards.ranking.global", { rank: formatNumber(pass.week.rank), n: formatNumber(pass.week.points) })}`);
  return { components: [container.addActionRowComponents(nav("ranking"))], files: [] };
}

function inviteTab(pass: Pass, userId: string): Built {
  const url = trackedInviteUrl(SITE_URL, referralRef(userId));
  const goals = pass.badges.filter((b) => b.fact === "referrals");
  const container = text(card(), `## 🤝 ${i18n.__("rewards.invite.title")}\n${i18n.__("rewards.invite.about")}`);
  text(
    container,
    goals
      .map((b) => {
        const skin = skinOfBadge(b.id);
        const prize = `**${badgeName(b.id)}**${skin ? ` + 🎨 ${skinName(skin)}` : ""}`;
        return `${b.owned ? "✅" : "◻️"} ${prize} · ${formatNumber(b.value)} / ${formatNumber(b.target)}`;
      })
      .join("\n")
  );
  text(container, `${i18n.__("rewards.invite.link")}\n\`\`\`\n${url}\n\`\`\`\n-# ${i18n.__("rewards.invite.rules")}`);
  container.addActionRowComponents((row) =>
    row.setComponents(new ButtonBuilder().setLabel(i18n.__("rewards.invite.add")).setEmoji("➕").setStyle(ButtonStyle.Link).setURL(url))
  );
  return { components: [container.addActionRowComponents(nav("invite"))], files: [] };
}

export function isTab(value: unknown): value is Tab {
  return typeof value === "string" && (TABS as readonly string[]).includes(value);
}

export async function buildTab(tab: Tab, who: { user: User; name: string; guildId: string | null }): Promise<Built> {
  const pass = await readPass(rewardDb, who.user.id);
  switch (tab) {
    case "badges": {
      const built = await badgesTab(pass, who.name);
      if (pass.fresh.length) await markSeen(rewardDb, who.user.id);
      return built;
    }
    case "skins":
      return skinsTab(pass);
    case "ranking":
      return rankingTab(pass, who.user.id, who.guildId);
    case "invite":
      return inviteTab(pass, who.user.id);
    default:
      return tasksTab(pass);
  }
}
