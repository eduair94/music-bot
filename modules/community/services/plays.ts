import { PlayHistory } from "../../../models/PlayHistory";
import { type AuthorPlays, artistsFromAuthors, songKey } from "./playsLogic";
import { WINDOW_DAYS } from "./listeningLogic";

/**
 * What the server's play history (services/playHistory.ts, kept 30 days)
 * says about the window: the songs and artists played most, and what each
 * member asked for. Only this server's rows are ever read.
 */

const QUERY_TIMEOUT_MS = 5_000;
/** Distinct authors read for the artist ranking; the long tail cannot reach the top. */
const AUTHOR_ROWS = 400;
/** Requests read per member for /match. */
const REQUEST_ROWS = 600;

const since = (now: number) => new Date(now - WINDOW_DAYS * 86_400_000);

export interface SongPlays {
  title: string;
  author: string;
  url: string;
  plays: number;
}

export interface ServerPlays {
  total: number;
  songs: SongPlays[];
  artists: Array<{ key: string; name: string; plays: number }>;
}

export async function serverPlays(guildId: string, limit = 5, now = Date.now()): Promise<ServerPlays> {
  const [facets] = await PlayHistory.aggregate<{
    total: Array<{ n: number }>;
    songs: Array<{ _id: { t: string; a: string }; plays: number; url: string }>;
    authors: Array<{ _id: string; plays: number }>;
  }>([
    { $match: { guildId, playedAt: { $gte: since(now) } } },
    {
      $facet: {
        total: [{ $count: "n" }],
        songs: [
          { $group: { _id: { t: "$title", a: "$author" }, plays: { $sum: 1 }, url: { $last: "$url" } } },
          { $sort: { plays: -1, "_id.t": 1 } },
          { $limit: limit }
        ],
        authors: [{ $group: { _id: "$author", plays: { $sum: 1 } } }, { $sort: { plays: -1 } }, { $limit: AUTHOR_ROWS }]
      }
    }
  ])
    .option({ maxTimeMS: QUERY_TIMEOUT_MS })
    .exec();
  return {
    total: facets?.total[0]?.n ?? 0,
    songs: (facets?.songs ?? []).map((s) => ({ title: s._id.t, author: s._id.a, url: s.url, plays: s.plays })),
    artists: artistsFromAuthors((facets?.authors ?? []).map((a) => ({ author: a._id ?? "", plays: a.plays }))).slice(0, limit)
  };
}

export interface MemberRequests {
  /** Plays per raw author. */
  authors: AuthorPlays[];
  /** Songs asked for, by songKey. */
  songs: Map<string, SongPlays>;
}

/** What each member asked for in this server in the window (autoplay picks are not theirs). */
export async function memberRequests(guildId: string, userIds: string[], now = Date.now()): Promise<Map<string, MemberRequests>> {
  const out = new Map<string, MemberRequests>(userIds.map((id) => [id, { authors: [], songs: new Map() }]));
  const rows = await Promise.all(
    userIds.map((id) =>
      PlayHistory.find(
        { guildId, "requestedBy.id": id, autoplay: { $ne: true }, playedAt: { $gte: since(now) } },
        { _id: 0, title: 1, author: 1, url: 1 }
      )
        .sort({ playedAt: -1 })
        .limit(REQUEST_ROWS)
        .maxTimeMS(QUERY_TIMEOUT_MS)
        .lean<Array<{ title: string; author: string; url: string }>>()
        .exec()
    )
  );
  userIds.forEach((id, i) => {
    const member = out.get(id)!;
    const authors = new Map<string, number>();
    for (const row of rows[i]) {
      authors.set(row.author ?? "", (authors.get(row.author ?? "") ?? 0) + 1);
      const key = songKey(row.title ?? "", row.author ?? "");
      const song = member.songs.get(key);
      if (song) song.plays++;
      else member.songs.set(key, { title: row.title, author: row.author, url: row.url, plays: 1 });
    }
    member.authors = [...authors].map(([author, plays]) => ({ author, plays }));
  });
  return out;
}
