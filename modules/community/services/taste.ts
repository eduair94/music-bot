import { genresFor } from "../../../services/levels/genres";
import { type ArtistMinutes, type Genre, genreMinutes } from "../../../services/levels/logic";
import { memberDays } from "./listeningDays";
import { memberActiveDays, memberArtists } from "./listeningLogic";
import { memberRequests, type SongPlays } from "./plays";
import { blendTaste } from "./playsLogic";

/**
 * A member's music taste in one server over the last 30 days: minutes
 * listened per artist (listening days) plus the songs they asked for (play
 * history), and the genres of those artists. Read only from this server's
 * rows, so /rank and /match never show what someone heard elsewhere.
 */

export interface MemberTaste {
  /** Most first. */
  artists: ArtistMinutes[];
  /** Most first; artists with no known genre are left out. */
  genres: Array<{ genre: Genre; minutes: number }>;
  /** Songs the member asked for, by songKey. */
  songs: Map<string, SongPlays>;
  /** Days in the window the member listened on. */
  activeDays: number;
  /** Minutes listened plus requests (playsLogic.MINUTES_PER_REQUEST each). */
  minutes: number;
}

export async function serverTaste(guildId: string, userIds: string[], now = Date.now()): Promise<Map<string, MemberTaste>> {
  const [days, requests] = await Promise.all([memberDays(guildId, userIds, now), memberRequests(guildId, userIds, now)]);
  const out = new Map<string, MemberTaste>();
  await Promise.all(
    userIds.map(async (id) => {
      const artists = blendTaste(memberArtists(days, id), requests.get(id)?.authors ?? []);
      const genreMap = await genresFor(artists).catch(() => new Map<string, Genre | null>());
      out.set(id, {
        artists,
        genres: genreMinutes(artists, (key) => genreMap.get(key)),
        songs: requests.get(id)?.songs ?? new Map(),
        activeDays: memberActiveDays(days, id),
        minutes: artists.reduce((sum, a) => sum + a.minutes, 0)
      });
    })
  );
  return out;
}
