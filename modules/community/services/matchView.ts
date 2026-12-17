import { ContainerBuilder, SeparatorSpacingSize } from "discord.js";
import { isHttpUrl, linkLabel, safeText } from "../../../utils/format";
import { i18n } from "../../../utils/i18n";
import { WINDOW_DAYS } from "./listeningLogic";
import { compatibility, meter, MIN_TASTE_MINUTES, sharedGenres, sharedSongs, verdictFor } from "./matchLogic";
import { type MemberTaste, serverTaste } from "./taste";

/** Festival-bill magenta (DESIGN.md). */
const MATCH_ACCENT = 0xc2187a;
const MAX_LINK_LENGTH = 150;
const SHARED_ARTISTS = 5;
const SHARED_SONGS = 3;
const SHARED_GENRES = 3;

export interface MatchMember {
  id: string;
  name: string;
  avatarUrl: string;
}

export type MatchResult =
  | { ok: true; components: ContainerBuilder[] }
  /** Who has too little listening here, and roughly how many more minutes each needs. */
  | { ok: false; short: Array<{ member: MatchMember; minutes: number }> };

function percent(ratio: number): number {
  return Math.round(ratio * 100);
}

export async function buildMatchView(guildId: string, a: MatchMember, b: MatchMember, now = Date.now()): Promise<MatchResult> {
  const tastes = await serverTaste(guildId, [a.id, b.id], now);
  const empty: MemberTaste = { artists: [], genres: [], songs: new Map(), activeDays: 0, minutes: 0 };
  const ta = tastes.get(a.id) ?? empty;
  const tb = tastes.get(b.id) ?? empty;
  const short = [
    { member: a, taste: ta },
    { member: b, taste: tb }
  ]
    .filter((x) => x.taste.minutes < MIN_TASTE_MINUTES)
    .map((x) => ({ member: x.member, minutes: Math.ceil(MIN_TASTE_MINUTES - x.taste.minutes) }));
  if (short.length) return { ok: false, short };

  const result = compatibility({ a: ta.artists, b: tb.artists, genresA: ta.genres, genresB: tb.genres });
  const container = new ContainerBuilder().setAccentColor(MATCH_ACCENT);
  const header = [
    `### 💞 ${safeText(a.name, 40)} × ${safeText(b.name, 40)}`,
    `## ${i18n.__mf("community.match.score", { score: result.score })}`,
    `\`${meter(result.score)}\``,
    `*${i18n.__(`community.match.verdict.${verdictFor(result.score)}`)}*`
  ].join("\n");
  container.addSectionComponents((s) => s.addTextDisplayComponents((t) => t.setContent(header)).setThumbnailAccessory((th) => th.setURL(b.avatarUrl)));

  const genreOverlap = result.genreOverlap;
  container.addTextDisplayComponents((t) =>
    t.setContent(
      genreOverlap === null
        ? i18n.__mf("community.match.breakdownArtists", { artists: percent(result.artistOverlap) })
        : i18n.__mf("community.match.breakdown", { artists: percent(result.artistOverlap), genres: percent(genreOverlap) })
    )
  );
  container.addSeparatorComponents((s) => s.setDivider(true).setSpacing(SeparatorSpacingSize.Small));

  const blocks: string[] = [];
  const artists = result.shared.slice(0, SHARED_ARTISTS).map((x) => `• ${safeText(x.name, 60)}`);
  blocks.push(`**🎤 ${i18n.__("community.match.sharedArtists")}**\n${artists.length ? artists.join("\n") : i18n.__("community.match.noShared")}`);
  const genres = sharedGenres(ta.genres, tb.genres, SHARED_GENRES).map((g) => i18n.__(`levels.genre.${g}`));
  if (genres.length) blocks.push(`**🎶 ${i18n.__("community.match.sharedGenres")}**\n${genres.join(" · ")}`);
  const songs = sharedSongs(ta.songs, tb.songs, SHARED_SONGS).map((s) => {
    const title = isHttpUrl(s.url) && s.url.length <= MAX_LINK_LENGTH ? `[${linkLabel(s.title, 55)}](${s.url})` : safeText(s.title, 55);
    return `• ${title}${s.author ? ` · ${safeText(s.author, 40)}` : ""}`;
  });
  if (songs.length) blocks.push(`**🎵 ${i18n.__("community.match.sharedSongs")}**\n${songs.join("\n")}`);
  container.addTextDisplayComponents((t) => t.setContent(blocks.join("\n\n")));
  container.addTextDisplayComponents((t) => t.setContent(`-# ${i18n.__mf("community.match.footer", { days: WINDOW_DAYS })}`));
  return { ok: true, components: [container] };
}

