import { ContainerBuilder } from "discord.js";
import { GAME_EMOJI, type GameResult } from "../../../shared/activityGames";
import { isGenreKey } from "../../../shared/previewPools";
import { flagOf, marketByCode, marketName } from "../../../services/charts";
import { mention } from "../../../structs/commandRegistry";
import { i18n } from "../../../utils/i18n";

/** Bypass's own accent, like the /guess cards. */
const ACCENT = 0xf8aa2a;
const MEDALS = ["🥇", "🥈", "🥉"];
/** Rows on the card; the Activity's own end screen shows everyone. */
export const CARD_ROWS = 10;

/** The ranking lines of a result: medal or place, member, points and correct answers. */
export function rankingLines(result: Pick<GameResult, "players" | "rounds">, locale = "en"): string[] {
  const number = new Intl.NumberFormat(locale);
  return result.players.slice(0, CARD_ROWS).map((player, i) => {
    const place = MEDALS[i] ?? `**${i + 1}.**`;
    const points = i18n.__mf("games.card.points", { points: number.format(player.points) });
    const correct = i18n.__mf("games.card.correct", { correct: player.correct, rounds: result.rounds });
    return `${place} <@${player.userId}> · ${points} · ${correct}`;
  });
}

/** "Rock · Song titles · 8 rounds": what the match was played on, in the current locale. */
export function setupLine(result: Pick<GameResult, "game" | "setup" | "rounds">, locale = "en"): string {
  const parts: string[] = [];
  const { genre, market, ask } = result.setup ?? {};
  if (isGenreKey(genre)) parts.push(i18n.__(`guess.genre.${genre}`));
  const chart = marketByCode(market);
  if (chart)
    parts.push(`${flagOf(chart.code)} ${i18n.__mf("games.card.chart", { market: marketName(chart, locale) })}`);
  if (result.game === "quiz" && ask) parts.push(i18n.__(`games.card.ask.${ask}`));
  parts.push(i18n.__mf("games.card.rounds", { rounds: result.rounds }));
  return parts.join(" · ");
}

/** The card posted in the channel when a match ends in the Activity. */
export function resultCard(result: GameResult, locale = "en"): ContainerBuilder {
  const title = `### ${GAME_EMOJI[result.game]} ${i18n.__mf("games.card.title", { game: i18n.__(`games.name.${result.game}`) })}`;
  const scored = result.players.filter((p) => p.points > 0);
  const lines = [title];
  lines.push(`-# ${setupLine(result, locale)}`);
  if (scored.length) lines.push(...rankingLines({ players: scored, rounds: result.rounds }, locale));
  else lines.push(i18n.__("games.card.nobody"));
  const more = scored.length - CARD_ROWS;
  if (more > 0) lines.push(`-# ${i18n.__mf("games.card.more", { count: more })}`);
  return new ContainerBuilder()
    .setAccentColor(ACCENT)
    .addTextDisplayComponents((t) => t.setContent(lines.join("\n")))
    .addSeparatorComponents((s) => s)
    .addTextDisplayComponents((t) => t.setContent(`-# ${i18n.__mf("games.card.again", { game: mention("game") })}`));
}
