import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  SeparatorSpacingSize,
  StringSelectMenuBuilder
} from "discord.js";
import { formatHours, formatNumber } from "../../../services/levels/view";
import { leaderboard, leaderboards, type LeaderboardBoard } from "../../../structs/leaderboards";
import { isHttpUrl, linkLabel, safeText, truncate } from "../../../utils/format";
import { i18n } from "../../../utils/i18n";
import { clampPage, DEFAULT_BOARD, pageButtonId, pageOf, placeLabel, rowsToRead, SERVER_VIEW, viewMenuId } from "./leaderboardLogic";
import { serverDays } from "./listeningDays";
import { summarizeDays, WINDOW_DAYS } from "./listeningLogic";
import { serverPlays } from "./plays";

/**
 * What /leaderboard shows: one registered board, page by page, with the
 * viewer's own position, or the server's last 30 days. Both carry the board
 * menu, so every view is one pick away from the others.
 */

/** Festival-bill stage colours (DESIGN.md): yellow for boards, cobalt for the stats. */
const BOARD_ACCENT = 0xf5b700;
const STATS_ACCENT = 0x2a5bd7;
const MAX_LINK_LENGTH = 150;
const TOP = 5;

export const V2_FLAGS = MessageFlags.IsComponentsV2;
export const NO_MENTIONS = { parse: [] as [] };

export interface ViewGuild {
  id: string;
  name: string;
}

export interface View {
  components: ContainerBuilder[];
}

/** The board to open when none (or an unknown one) is asked for. */
export function defaultView(): string {
  return leaderboard(DEFAULT_BOARD) ? DEFAULT_BOARD : (leaderboards()[0]?.id ?? SERVER_VIEW);
}

/** Every view a member can pick: the registered boards, then the server stats. */
export function viewChoices(): Array<{ id: string; emoji: string; name: string }> {
  return [
    ...leaderboards().map((b) => ({ id: b.id, emoji: b.emoji, name: i18n.__(b.nameKey) })),
    { id: SERVER_VIEW, emoji: "📊", name: i18n.__mf("community.server.name", { days: WINDOW_DAYS }) }
  ];
}

/** /leaderboard's autocomplete: the views whose id or name contains what was typed. */
export function matchViews(typed: string): Array<{ name: string; value: string }> {
  const q = typed.toLocaleLowerCase().trim();
  return viewChoices()
    .filter((v) => !q || v.id.includes(q) || v.name.toLocaleLowerCase().includes(q))
    .slice(0, 25)
    .map((v) => ({ name: truncate(`${v.emoji} ${v.name}`, 100), value: v.id }));
}

function viewMenu(selected: string, viewerId: string): ActionRowBuilder<StringSelectMenuBuilder> {
  return new ActionRowBuilder<StringSelectMenuBuilder>().setComponents(
    new StringSelectMenuBuilder()
      .setCustomId(viewMenuId(viewerId))
      .setPlaceholder(i18n.__("community.leaderboard.pick"))
      .addOptions(
        viewChoices().map((v) => ({ label: truncate(v.name, 100), value: v.id, emoji: v.emoji, default: v.id === selected }))
      )
  );
}

function valueText(board: LeaderboardBoard, value: number): string {
  return i18n.__mf(board.unitKey, { value: formatNumber(value) });
}

export async function buildBoardView(guild: ViewGuild, board: LeaderboardBoard, page: number, viewerId: string): Promise<View> {
  const [rows, you] = await Promise.all([board.top(guild.id, rowsToRead(page)), board.rankOf(guild.id, viewerId)]);
  const shown = pageOf(rows, page);
  const current = clampPage(page);

  const container = new ContainerBuilder().setAccentColor(BOARD_ACCENT);
  container.addTextDisplayComponents((t) =>
    t.setContent(`### ${board.emoji} ${i18n.__mf("community.leaderboard.title", { board: i18n.__(board.nameKey), server: safeText(guild.name, 60) })}`)
  );
  container.addSeparatorComponents((s) => s.setDivider(true).setSpacing(SeparatorSpacingSize.Small));

  if (shown.rows.length === 0) {
    container.addTextDisplayComponents((t) => t.setContent(i18n.__(current === 0 ? "community.leaderboard.empty" : "community.leaderboard.pastEnd")));
  } else {
    const lines = shown.rows.map((row, i) => {
      const line = `${placeLabel(shown.start + i + 1)} <@${row.userId}> · ${valueText(board, row.value)}`;
      return row.userId === viewerId ? `**${line}**` : line;
    });
    container.addTextDisplayComponents((t) => t.setContent(lines.join("\n")));
  }

  container.addSeparatorComponents((s) => s.setDivider(false).setSpacing(SeparatorSpacingSize.Small));
  const position = you
    ? i18n.__mf("community.leaderboard.you", { rank: formatNumber(you.rank), value: valueText(board, you.value) })
    : i18n.__("community.leaderboard.youNone");
  container.addTextDisplayComponents((t) =>
    t.setContent(`📍 ${position}\n-# ${i18n.__mf("community.leaderboard.page", { page: current + 1 })}`)
  );

  container.addActionRowComponents(viewMenu(board.id, viewerId));
  if (current > 0 || shown.hasNext) {
    container.addActionRowComponents((row) =>
      row.setComponents(
        new ButtonBuilder()
          .setCustomId(pageButtonId(board.id, current - 1, viewerId))
          .setEmoji("◀️")
          .setLabel(i18n.__("community.leaderboard.prev"))
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(current === 0),
        new ButtonBuilder()
          .setCustomId(pageButtonId(board.id, current + 1, viewerId))
          .setEmoji("▶️")
          .setLabel(i18n.__("community.leaderboard.next"))
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(!shown.hasNext)
      )
    );
  }
  return { components: [container] };
}

/** A Discord timestamp that shows the day in each reader's own time zone (noon UTC keeps the date right almost everywhere). */
function dayStamp(day: string): string {
  return `<t:${Math.floor(Date.parse(`${day}T12:00:00.000Z`) / 1000)}:D>`;
}

/** A Discord timestamp of today's `hour` UTC, which each reader sees in their own time. */
function hourStamp(hour: number, now: number): string {
  const d = new Date(now);
  return `<t:${Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour) / 1000)}:t>`;
}

function section(title: string, lines: string[]): string {
  return `**${title}**\n${lines.join("\n")}`;
}

export async function buildServerStatsView(guild: ViewGuild, viewerId: string, now = Date.now()): Promise<View> {
  const [days, plays] = await Promise.all([serverDays(guild.id, now), serverPlays(guild.id, TOP, now)]);
  const listening = summarizeDays(days, TOP);

  const container = new ContainerBuilder().setAccentColor(STATS_ACCENT);
  container.addTextDisplayComponents((t) =>
    t.setContent(`### 📊 ${i18n.__mf("community.server.title", { server: safeText(guild.name, 60), days: WINDOW_DAYS })}`)
  );
  container.addSeparatorComponents((s) => s.setDivider(true).setSpacing(SeparatorSpacingSize.Small));

  if (listening.minutes === 0 && plays.total === 0) {
    container.addTextDisplayComponents((t) => t.setContent(i18n.__mf("community.server.empty", { days: WINDOW_DAYS })));
    container.addActionRowComponents(viewMenu(SERVER_VIEW, viewerId));
    return { components: [container] };
  }

  // Songs but no listening minutes: the play history reaches back further than the listening days do.
  const summary =
    listening.minutes > 0
      ? i18n.__mf("community.server.summary", {
          hours: formatHours(listening.minutes),
          listeners: formatNumber(listening.listeners),
          plays: formatNumber(plays.total),
          active: formatNumber(listening.activeDays),
          days: WINDOW_DAYS
        })
      : `${i18n.__mf("community.server.summaryPlays", { plays: formatNumber(plays.total) })}\n-# ${i18n.__("community.server.noListening")}`;
  container.addTextDisplayComponents((t) => t.setContent(summary));

  const blocks: string[] = [];
  if (listening.topListeners.length) {
    blocks.push(
      section(
        `🎧 ${i18n.__("community.server.listeners")}`,
        listening.topListeners.map((l, i) => `${placeLabel(i + 1)} <@${l.userId}> · ${i18n.__mf("community.server.hours", { hours: formatHours(l.minutes) })}`)
      )
    );
  }
  if (plays.songs.length) {
    blocks.push(
      section(
        `🎵 ${i18n.__("community.server.songs")}`,
        plays.songs.map((s, i) => {
          const title = isHttpUrl(s.url) && s.url.length <= MAX_LINK_LENGTH ? `[${linkLabel(s.title, 55)}](${s.url})` : safeText(s.title, 55);
          const by = s.author ? ` · ${safeText(s.author, 40)}` : "";
          return `${placeLabel(i + 1)} ${title}${by} · ${i18n.__mf("community.server.plays", { plays: formatNumber(s.plays) })}`;
        })
      )
    );
  }
  if (plays.artists.length) {
    blocks.push(
      section(
        `🎤 ${i18n.__("community.server.artists")}`,
        plays.artists.map((a, i) => `${placeLabel(i + 1)} ${safeText(a.name, 60)} · ${i18n.__mf("community.server.plays", { plays: formatNumber(a.plays) })}`)
      )
    );
  }
  const busiest: string[] = [];
  if (listening.busiestDay) {
    busiest.push(i18n.__mf("community.server.busiestDay", { day: dayStamp(listening.busiestDay.day), hours: formatHours(listening.busiestDay.minutes) }));
  }
  if (listening.busiestHour) busiest.push(i18n.__mf("community.server.busiestHour", { time: hourStamp(listening.busiestHour.hour, now) }));
  if (busiest.length) blocks.push(section(`⏰ ${i18n.__("community.server.busiest")}`, busiest));
  if (listening.topChannels.length) {
    blocks.push(
      section(
        `🔊 ${i18n.__("community.server.channels")}`,
        listening.topChannels.map((c) => `<#${c.channelId}> · ${i18n.__mf("community.server.hours", { hours: formatHours(c.minutes) })}`)
      )
    );
  }
  if (blocks.length) {
    container.addSeparatorComponents((s) => s.setDivider(false).setSpacing(SeparatorSpacingSize.Small));
    container.addTextDisplayComponents((t) => t.setContent(truncate(blocks.join("\n\n"), 3500)));
  }
  container.addTextDisplayComponents((t) => t.setContent(`-# ${i18n.__("community.server.footer")}`));
  container.addActionRowComponents(viewMenu(SERVER_VIEW, viewerId));
  return { components: [container] };
}

/** The view a picker value or command option stands for (unknown ones fall back to the default). */
export function buildView(guild: ViewGuild, view: string, page: number, viewerId: string): Promise<View> {
  if (view === SERVER_VIEW) return buildServerStatsView(guild, viewerId);
  const board = leaderboard(view) ?? leaderboard(defaultView());
  return board ? buildBoardView(guild, board, page, viewerId) : buildServerStatsView(guild, viewerId);
}
