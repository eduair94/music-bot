import { artistKey, type ArtistMinutes, leadArtist } from "../../../services/levels/logic";

/**
 * Play-history counts (models/PlayHistory.ts) turned into artists and songs
 * the community views can compare. Pure.
 */

export interface AuthorPlays {
  author: string;
  plays: number;
}

/** Track authors ("Daft Punk - Topic", "DuaLipaVEVO", "A feat. B") merged into clean artists, most plays first. */
export function artistsFromAuthors(rows: readonly AuthorPlays[]): Array<{ key: string; name: string; plays: number }> {
  const totals = new Map<string, { key: string; name: string; plays: number }>();
  for (const row of rows) {
    const name = leadArtist(row.author);
    const key = name ? artistKey(name) : "";
    if (!name || !key || row.plays <= 0) continue;
    const found = totals.get(key);
    if (found) found.plays += row.plays;
    else totals.set(key, { key, name, plays: row.plays });
  }
  return [...totals.values()].sort((a, b) => b.plays - a.plays || a.key.localeCompare(b.key));
}

/** Same song across sources and spellings: lowercase title and lead artist, punctuation dropped. */
export function songKey(title: string, author: string): string {
  const artist = leadArtist(author) ?? "";
  return `${artistKey(artist)}|${artistKey(title.replace(/\s*[([][^)\]]*(official|video|audio|lyric|visuali[sz]er|remaster)[^)\]]*[)\]]/gi, ""))}`;
}

/** Minutes one requested song stands for when blended with minutes listened (about one song's length). */
export const MINUTES_PER_REQUEST = 3;

/**
 * A member's taste: minutes listened per artist plus the songs they asked
 * for, each request worth MINUTES_PER_REQUEST. Requests keep the match useful
 * for members who mostly queue music, and while the listening days are new.
 */
export function blendTaste(listened: readonly ArtistMinutes[], requested: readonly AuthorPlays[]): ArtistMinutes[] {
  const out = new Map<string, ArtistMinutes>(listened.map((a) => [a.key, { ...a }]));
  for (const artist of artistsFromAuthors(requested)) {
    const minutes = artist.plays * MINUTES_PER_REQUEST;
    const found = out.get(artist.key);
    if (found) found.minutes += minutes;
    else out.set(artist.key, { key: artist.key, name: artist.name, minutes });
  }
  return [...out.values()].sort((a, b) => b.minutes - a.minutes || a.key.localeCompare(b.key));
}
