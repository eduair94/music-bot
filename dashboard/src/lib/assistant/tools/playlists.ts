/**
 * Playlist tools: the signed-in member's own saved playlists (the dashboard
 * calls them collections) and a song search through the bot.
 *
 * - Every call is scoped to `ctx.user.id` by `deps.collections`; there is no
 *   way to name another member's playlist.
 * - Positions are 1-based in the tools (1 = first saved song) and 0-based in
 *   `removeTracks`.
 * - Renaming, deleting and removing songs go through a Confirm card. Removing
 *   songs shifts every later position, so the card is bound to the songs it
 *   named: `prepare` signs their URLs and both `prepare` (on Confirm) and
 *   `execute` refuse when the playlist no longer holds them at those positions.
 *
 * Schemas follow the strict-tool budget (see guild.ts): every parameter is
 * required, `guildId` is "" for the page's server and `duration` is "" when
 * unknown. `parse` is more forgiving than the schema where that is harmless
 * (absent or null values read as ""), never where it would be unsafe.
 *
 * Pure: relative imports only; server modules are type-only.
 */

import type { LiveTrack } from "../../../../../shared/fleet";
import type { CollectionResult, TrackInput } from "../../collections";
import { fmtMs, trackMs } from "../../dash/format";
import { botOfflineResult, deniedResult, invalid } from "./errors";
import {
  accessFailure,
  clip,
  fail,
  fields,
  fitData,
  given,
  GUILD_ID_SCHEMA,
  MAX_QUERY_CHARS,
  memberAccess,
  parseGuildId,
  plural,
  type AccessOutcome,
  type Parsed,
} from "./guild";
import type { AssistantTool, Prepared, ServerSummary, ToolContext, ToolDeps, ToolResult } from "./types";

// ------------------------------------------------------------------ shared

const MAX_PLAYLISTS = 25;
const MAX_NAME_CHARS = 100;
const MAX_TITLE_CHARS = 200;
const MAX_AUTHOR_CHARS = 200;
const MAX_TRACK_URL_CHARS = 500;
const MAX_SEARCH_RESULTS = 5;
const MAX_POSITIONS = 100;
const MAX_POSITION = 100_000;
/** Longest song URL a Confirm card can carry in its signed arguments. */
const MAX_SIGNED_URL_CHARS = 2000;
const MAX_CARD_SONGS = 10;
const SEARCH_TIMEOUT_MS = 20_000;

/** A Mongo ObjectId as text. */
const COLLECTION_ID = /^[0-9a-f]{24}$/i;
/** "m:ss" or "h:mm:ss", the way the bot writes a song's length. */
const CLOCK = /^(\d{1,3}):([0-5]\d)(?::([0-5]\d))?$/;
const HTTP_URL = /^https?:\/\/[^\s\u0000-\u001f\u007f]+$/i;

const PLAYLIST_CHANGED = "The playlist changed; ask again.";
const NO_BYPASS = "Add Bypass to a server first.";

const quote = (text: string) => `“${text}”`;

const notFound = (): ToolResult => ({ ok: false, error: "not_found", summary: "Playlist not found." });

/** A refused library call as a result: a missing playlist is "not found", anything else carries the library's own words. */
function collectionFailure(result: Extract<CollectionResult<unknown>, { ok: false }>): ToolResult {
  return result.status === 404 ? notFound() : invalid(result.error);
}

/** The member the tool acts for. `runTool` never lets an anonymous visitor reach a tool, so this cannot be null in practice. */
function userId(ctx: ToolContext): string {
  if (!ctx.user) throw new Error("playlist tool ran without a signed-in member");
  return ctx.user.id;
}

function parseCollectionId(raw: unknown): Parsed<string> {
  if (typeof raw !== "string" || !COLLECTION_ID.test(raw)) return fail("collectionId must be a playlist id from list_my_playlists (24 hexadecimal characters)");
  return { ok: true, value: raw };
}

function parseName(raw: unknown): Parsed<string> {
  const name = typeof raw === "string" ? raw.trim() : "";
  if (name.length === 0 || name.length > MAX_NAME_CHARS) return fail(`name must be 1 to ${MAX_NAME_CHARS} characters`);
  return { ok: true, value: name };
}

/** A link a saved song can carry: http(s), no whitespace or control characters, at most 500 characters. */
const isSavableUrl = (url: unknown): url is string => typeof url === "string" && url.length <= MAX_TRACK_URL_CHARS && HTTP_URL.test(url);

/** `"3:20"` → 200, `"1:02:03"` → 3723; null when the text is not a clock reading. */
function clockSeconds(text: string): number | null {
  const match = CLOCK.exec(text);
  if (!match) return null;
  const [, first, second, third] = match;
  return third === undefined ? Number(first) * 60 + Number(second) : Number(first) * 3600 + Number(second) * 60 + Number(third);
}

const COLLECTION_ID_SCHEMA = { type: "string", description: "Playlist id from list_my_playlists." };

const COLLECTION_ONLY_SCHEMA = {
  type: "object",
  properties: { collectionId: COLLECTION_ID_SCHEMA },
  required: ["collectionId"],
  additionalProperties: false,
};

interface CollectionOnly {
  collectionId: string;
}

function parseCollectionOnly(input: unknown): Parsed<CollectionOnly> {
  const collectionId = parseCollectionId(fields(input).collectionId);
  return collectionId.ok ? { ok: true, value: { collectionId: collectionId.value } } : collectionId;
}

// ------------------------------------------------------------------ list_my_playlists

export const listMyPlaylistsTool: AssistantTool<Record<string, never>> = {
  name: "list_my_playlists",
  kind: "read",
  auth: "session",
  label: "Listing your playlists",
  description:
    "The visitor's saved playlists, newest change first (up to 25): id, name and number of songs. " +
    "Use it to find a playlist's id (collectionId) for the other playlist tools.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  parse: () => ({ ok: true, value: {} }),
  async execute(_input, ctx, deps) {
    const playlists = await deps.collections.list(userId(ctx));
    const shown = playlists.slice(0, MAX_PLAYLISTS);
    const data = fitData([60, 32, 16], (cap) => shown.map((p) => ({ id: p.id, name: clip(p.name, cap), trackCount: p.trackCount })));
    if (playlists.length === 0) return { ok: true, summary: "The visitor has no playlists yet.", data };
    const cut = playlists.length > MAX_PLAYLISTS ? `; the first ${MAX_PLAYLISTS} are listed` : "";
    return { ok: true, summary: `The visitor has ${plural(playlists.length, "playlist")}${cut}.`, data };
  },
};

// ------------------------------------------------------------------ create_playlist

interface NameInput {
  name: string;
}

export const createPlaylistTool: AssistantTool<NameInput> = {
  name: "create_playlist",
  kind: "act",
  auth: "session",
  label: "Creating a playlist",
  description: "Create an empty playlist for the visitor. The name is 1 to 100 characters and must not match one of their other playlists.",
  inputSchema: {
    type: "object",
    properties: { name: { type: "string", description: "The playlist's name." } },
    required: ["name"],
    additionalProperties: false,
  },
  parse(input) {
    const name = parseName(fields(input).name);
    return name.ok ? { ok: true, value: { name: name.value } } : name;
  },
  async execute(input, ctx, deps) {
    const result = await deps.collections.create(userId(ctx), input.name);
    if (!result.ok) return invalid(result.error);
    const { id, name, trackCount } = result.value;
    return { ok: true, summary: `Created the playlist ${quote(name)}.`, data: { id, name, trackCount } };
  },
};

// ------------------------------------------------------------------ search_songs

interface SearchInput {
  query: string;
  guildId: string | null;
}

/** The server to search through: the one named, else the page's, else the member's first server with Bypass. */
async function searchAccess(guildId: string | null, ctx: ToolContext, deps: ToolDeps): Promise<AccessOutcome> {
  let id = guildId ?? ctx.currentGuildId;
  if (!id) {
    let servers: ServerSummary[];
    try {
      servers = await deps.listServers();
    } catch (error) {
      return { ok: false, result: accessFailure(error, ctx) };
    }
    id = servers.find((s) => s.hasBypass)?.id ?? null;
    if (!id) return { ok: false, result: invalid(NO_BYPASS) };
  }
  return memberAccess(id, ctx, deps);
}

/** The bot's `{ results }` as a list; anything else reads as no results. */
function searchResults(data: unknown): LiveTrack[] {
  const results = (data as { results?: unknown } | null | undefined)?.results;
  return Array.isArray(results) ? (results as LiveTrack[]) : [];
}

/** The text the model passes on as `duration`: the bot's own, else made from its length in milliseconds, else "". */
function durationText(track: LiveTrack): string {
  if (typeof track.duration === "string" && track.duration) return track.duration;
  return typeof track.durationMs === "number" && track.durationMs > 0 ? fmtMs(track.durationMs) : "";
}

/** Only results `add_to_playlist` would accept, so the model never gets a song it cannot save. */
const isSavableResult = (track: LiveTrack): boolean =>
  Boolean(track) && typeof track === "object" && typeof track.title === "string" && track.title.trim().length > 0 && isSavableUrl(track.url);

export const searchSongsTool: AssistantTool<SearchInput> = {
  name: "search_songs",
  kind: "act",
  auth: "session",
  label: "Searching songs",
  description:
    "Search for songs through Bypass (up to 5 results: title, author, url, duration like 3:20). Nothing is played or saved. " +
    "Use it to find the exact song, then pass the result to add_to_playlist as it is.",
  inputSchema: {
    type: "object",
    properties: {
      query: { type: "string", description: "Song name, artist or both." },
      guildId: {
        type: "string",
        description: 'Server id from the context or from list_my_servers. "" means the server in the context, or else the visitor\'s first server with Bypass.',
      },
    },
    required: ["query", "guildId"],
    additionalProperties: false,
  },
  timeoutMs: () => SEARCH_TIMEOUT_MS,
  parse(input) {
    const f = fields(input);
    const query = typeof f.query === "string" ? f.query.trim() : "";
    if (query.length === 0 || query.length > MAX_QUERY_CHARS) return fail(`query must be 1 to ${MAX_QUERY_CHARS} characters`);
    const guildId = parseGuildId(f.guildId);
    if (!guildId.ok) return guildId;
    return { ok: true, value: { query, guildId: guildId.value } };
  },
  async execute(input, ctx, deps) {
    const outcome = await searchAccess(input.guildId, ctx, deps);
    if (!outcome.ok) return outcome.result;
    const result = await deps.runCommand(outcome.access, "search", { query: input.query }, 1);
    // An unanswered search carries no results; it must not read as "nothing found".
    if (result.queued) return botOfflineResult("Bypass did not answer in time; try the search again in a moment.");
    if (!result.ok) {
      return result.status === 403 ? deniedResult(result.reason || result.message) : { ok: false, error: "failed", summary: result.message };
    }
    const songs = searchResults(result.data).filter(isSavableResult).slice(0, MAX_SEARCH_RESULTS);
    const data = fitData([150, 90, 45], (cap) =>
      songs.map((t) => ({ title: clip(t.title, cap), author: clip(typeof t.author === "string" ? t.author : "", Math.ceil((cap * 2) / 3)), url: t.url, duration: durationText(t) })),
    );
    const asked = quote(clip(input.query, 60));
    if (songs.length === 0) return { ok: true, summary: `No songs found for ${asked}.`, data };
    return { ok: true, summary: `Found ${plural(songs.length, "song")} for ${asked}.`, data };
  },
};

// ------------------------------------------------------------------ add_to_playlist

interface AddInput extends CollectionOnly {
  track: TrackInput;
}

function parseTrack(raw: unknown): Parsed<TrackInput> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fail("track must be an object with title, author, url and duration");
  const t = raw as Record<string, unknown>;

  const title = typeof t.title === "string" ? t.title.trim() : "";
  if (title.length === 0 || title.length > MAX_TITLE_CHARS) return fail(`track.title must be 1 to ${MAX_TITLE_CHARS} characters`);

  let author = "";
  if (given(t, "author")) {
    author = typeof t.author === "string" ? t.author.trim() : "";
    if (typeof t.author !== "string" || author.length > MAX_AUTHOR_CHARS) return fail(`track.author must be at most ${MAX_AUTHOR_CHARS} characters`);
  }

  const url = typeof t.url === "string" ? t.url.trim() : "";
  if (!isSavableUrl(url)) return fail(`track.url must be an http:// or https:// link of at most ${MAX_TRACK_URL_CHARS} characters`);

  let seconds = 0;
  if (given(t, "duration") && t.duration !== "") {
    const parsed = typeof t.duration === "string" ? clockSeconds(t.duration.trim()) : null;
    if (parsed === null) return fail('track.duration must look like "3:20" or "1:02:03", or be "" when unknown');
    seconds = parsed;
  }

  // An unknown author is stored as "Unknown" and an unknown length as 0 by the library: leave them out.
  return { ok: true, value: { title, url, ...(author ? { author } : {}), ...(seconds > 0 ? { duration: seconds } : {}) } };
}

export const addToPlaylistTool: AssistantTool<AddInput> = {
  name: "add_to_playlist",
  kind: "act",
  auth: "session",
  label: "Saving a song",
  description:
    "Save one song to one of the visitor's playlists. Copy title, author, url and duration exactly from a search_songs result " +
    '(duration is "" when the result has none). The url must be an http(s) link.',
  inputSchema: {
    type: "object",
    properties: {
      collectionId: COLLECTION_ID_SCHEMA,
      track: {
        type: "object",
        description: "The song, as search_songs returned it.",
        properties: {
          title: { type: "string", description: "Song title." },
          author: { type: "string", description: "Artist or channel." },
          url: { type: "string", description: "Link to the song, starting with https:// or http://." },
          duration: { type: "string", description: 'Length as m:ss or h:mm:ss, or "" when unknown.' },
        },
        required: ["title", "author", "url", "duration"],
        additionalProperties: false,
      },
    },
    required: ["collectionId", "track"],
    additionalProperties: false,
  },
  parse(input) {
    const f = fields(input);
    const collectionId = parseCollectionId(f.collectionId);
    if (!collectionId.ok) return collectionId;
    const track = parseTrack(f.track);
    if (!track.ok) return track;
    return { ok: true, value: { collectionId: collectionId.value, track: track.value } };
  },
  async execute(input, ctx, deps) {
    const result = await deps.collections.addTracks(userId(ctx), input.collectionId, [input.track]);
    if (!result.ok) return collectionFailure(result);
    return {
      ok: true,
      summary: `Added ${quote(clip(input.track.title, 80))} to the playlist (${plural(result.value.totalTracks, "song")} now).`,
      data: result.value,
    };
  },
};

// ------------------------------------------------------------------ save_current_song

interface SaveInput extends CollectionOnly {
  guildId: string | null;
}

export const saveCurrentSongTool: AssistantTool<SaveInput> = {
  name: "save_current_song",
  kind: "act",
  auth: "session",
  label: "Saving the current song",
  description: "Save the song Bypass is playing right now in a server to one of the visitor's playlists.",
  inputSchema: {
    type: "object",
    properties: { collectionId: COLLECTION_ID_SCHEMA, guildId: GUILD_ID_SCHEMA },
    required: ["collectionId", "guildId"],
    additionalProperties: false,
  },
  parse(input) {
    const f = fields(input);
    const collectionId = parseCollectionId(f.collectionId);
    if (!collectionId.ok) return collectionId;
    const guildId = parseGuildId(f.guildId);
    if (!guildId.ok) return guildId;
    return { ok: true, value: { collectionId: collectionId.value, guildId: guildId.value } };
  },
  async execute(input, ctx, deps) {
    const outcome = await memberAccess(input.guildId, ctx, deps);
    if (!outcome.ok) return outcome.result;
    const state = await deps.readPlayback(outcome.access.guildId, 1);
    const current = state?.currentTrack;
    if (!current) return invalid("Nothing is playing right now.");

    const url = typeof current.url === "string" ? current.url.trim() : "";
    if (!isSavableUrl(url)) return invalid("The song playing now has no link that can be saved.");
    const title = clip((current.title ?? "").trim() || "Unknown title", MAX_TITLE_CHARS);
    const author = clip((current.author ?? "").trim(), MAX_AUTHOR_CHARS);
    // Same length the player shows: the exact milliseconds when the bot has them, else the m:ss text; 0 for a live stream.
    const seconds = Math.round(trackMs(current) / 1000);
    const track: TrackInput = { title, url, ...(author ? { author } : {}), ...(seconds > 0 ? { duration: seconds } : {}) };

    const result = await deps.collections.addTracks(userId(ctx), input.collectionId, [track]);
    if (!result.ok) return collectionFailure(result);
    return {
      ok: true,
      summary: `Saved ${quote(clip(title, 80))} to the playlist (${plural(result.value.totalTracks, "song")} now).`,
      data: result.value,
    };
  },
};

// ------------------------------------------------------------------ rename_playlist

interface RenameInput extends CollectionOnly, NameInput {}

export const renamePlaylistTool: AssistantTool<RenameInput> = {
  name: "rename_playlist",
  kind: "confirm",
  auth: "session",
  label: "Preparing rename",
  description:
    "Rename one of the visitor's playlists (new name 1 to 100 characters, not used by another playlist). " +
    "Shows a Confirm card; nothing changes until the visitor presses Confirm.",
  inputSchema: {
    type: "object",
    properties: { collectionId: COLLECTION_ID_SCHEMA, name: { type: "string", description: "The new name." } },
    required: ["collectionId", "name"],
    additionalProperties: false,
  },
  parse(input) {
    const f = fields(input);
    const collectionId = parseCollectionId(f.collectionId);
    if (!collectionId.ok) return collectionId;
    const name = parseName(f.name);
    if (!name.ok) return name;
    return { ok: true, value: { collectionId: collectionId.value, name: name.value } };
  },
  async prepare(input, ctx, deps): Promise<Prepared<RenameInput> | ToolResult> {
    const playlist = await deps.collections.get(userId(ctx), input.collectionId);
    if (!playlist) return notFound();
    if (playlist.name === input.name) return invalid("The playlist already has that name.");
    return { card: { title: `Rename playlist ${quote(playlist.name)} to ${quote(input.name)}`, lines: [] }, args: input };
  },
  async execute(input, ctx, deps) {
    const result = await deps.collections.rename(userId(ctx), input.collectionId, input.name);
    if (!result.ok) return collectionFailure(result);
    const { id, name, trackCount } = result.value;
    return { ok: true, summary: `Renamed the playlist to ${quote(name)}.`, data: { id, name, trackCount } };
  },
};

// ------------------------------------------------------------------ delete_playlist

export const deletePlaylistTool: AssistantTool<CollectionOnly> = {
  name: "delete_playlist",
  kind: "confirm",
  auth: "session",
  label: "Preparing delete",
  description:
    "Delete one of the visitor's playlists with all its songs. Shows a Confirm card naming the playlist; " +
    "nothing is deleted until the visitor presses Confirm, and it cannot be undone.",
  inputSchema: COLLECTION_ONLY_SCHEMA,
  parse: parseCollectionOnly,
  async prepare(input, ctx, deps): Promise<Prepared<CollectionOnly> | ToolResult> {
    const playlist = await deps.collections.get(userId(ctx), input.collectionId);
    if (!playlist) return notFound();
    return {
      card: { title: `Delete playlist ${quote(playlist.name)} (${plural(playlist.tracks.length, "song")})`, lines: ["This cannot be undone."] },
      args: input,
    };
  },
  async execute(input, ctx, deps) {
    const result = await deps.collections.remove(userId(ctx), input.collectionId);
    if (!result.ok) return collectionFailure(result);
    return { ok: true, summary: "Deleted the playlist." };
  },
};

// ------------------------------------------------------------------ remove_from_playlist

interface RemoveInput extends CollectionOnly {
  /** 1-based, no repeats. */
  positions: number[];
  /**
   * Parse-only, never in the schema: the URL of the song at each of
   * `positions` when the Confirm card was made. `prepare` fills it in and it
   * is signed with the card, so Confirm removes the songs the card named.
   */
  trackUrls?: string[];
}

const isPlaylistPosition = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= MAX_POSITION;

function parseRemove(input: unknown): Parsed<RemoveInput> {
  const f = fields(input);
  const collectionId = parseCollectionId(f.collectionId);
  if (!collectionId.ok) return collectionId;
  const list = f.positions;
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_POSITIONS || !list.every(isPlaylistPosition)) {
    return fail(`positions must be 1 to ${MAX_POSITIONS} whole numbers from 1 (1 = the first song)`);
  }
  // The library removes a repeated index twice, so each position is kept once.
  const positions = [...new Set(list as number[])];
  const value: RemoveInput = { collectionId: collectionId.value, positions };
  if (given(f, "trackUrls")) {
    const urls = f.trackUrls;
    const aligned =
      list.length === positions.length &&
      Array.isArray(urls) &&
      urls.length === positions.length &&
      urls.every((url) => typeof url === "string" && url.length > 0 && url.length <= MAX_SIGNED_URL_CHARS);
    if (!aligned) return fail("trackUrls must give one song URL per remove position");
    value.trackUrls = urls as string[];
  }
  return { ok: true, value };
}

/** True when the playlist still holds the signed songs at the signed positions. */
const holdsSignedSongs = (input: RemoveInput, tracks: { url: string }[]): boolean =>
  input.positions.every((position, i) => tracks[position - 1]?.url === input.trackUrls?.[i]);

export const removeFromPlaylistTool: AssistantTool<RemoveInput> = {
  name: "remove_from_playlist",
  kind: "confirm",
  auth: "session",
  label: "Preparing removal",
  description:
    "Remove songs from one of the visitor's playlists by position (1 = the first song, in the order the playlist lists them). " +
    "Shows a Confirm card naming the songs; nothing is removed until the visitor presses Confirm, and it cannot be undone. " +
    "Only use positions the visitor gave you.",
  inputSchema: {
    type: "object",
    properties: {
      collectionId: COLLECTION_ID_SCHEMA,
      positions: { type: "array", items: { type: "integer" }, description: "Positions of the songs to remove (1 = the first song)." },
    },
    required: ["collectionId", "positions"],
    additionalProperties: false,
  },
  parse: parseRemove,
  async prepare(input, ctx, deps): Promise<Prepared<RemoveInput> | ToolResult> {
    const playlist = await deps.collections.get(userId(ctx), input.collectionId);
    if (!playlist) return notFound();
    const { tracks } = playlist;

    if (input.trackUrls) {
      // Confirm: the songs must still be where the card said.
      if (!holdsSignedSongs(input, tracks)) return invalid(PLAYLIST_CHANGED);
    } else {
      const past = input.positions.find((p) => p > tracks.length);
      if (past !== undefined) return invalid(`Position ${past} is past the end of the playlist (${plural(tracks.length, "song")}).`);
    }
    const urls = input.positions.map((p) => tracks[p - 1].url);
    if (urls.some((url) => !url || url.length > MAX_SIGNED_URL_CHARS)) return invalid("Those songs cannot be removed from here; use the playlist page.");

    const lines = input.positions.slice(0, MAX_CARD_SONGS).map((p) => clip(tracks[p - 1].title, 80));
    if (input.positions.length > MAX_CARD_SONGS) lines.push(`…and ${input.positions.length - MAX_CARD_SONGS} more`);
    lines.push("This cannot be undone.");
    return {
      card: { title: `Remove ${plural(input.positions.length, "song")} from ${quote(playlist.name)}`, lines },
      args: input.trackUrls ? input : { ...input, trackUrls: urls },
    };
  },
  async execute(input, ctx, deps) {
    const user = userId(ctx);
    // Removing is irreversible and positions shift, so it runs only on songs verified right now against the signed URLs.
    // `prepare` always signs them; a call without them was never confirmed and is refused before anything is read or removed.
    if (!input.trackUrls) return invalid(PLAYLIST_CHANGED);
    const playlist = await deps.collections.get(user, input.collectionId);
    if (!playlist) return notFound();
    if (!holdsSignedSongs(input, playlist.tracks)) return invalid(PLAYLIST_CHANGED);
    const result = await deps.collections.removeTracks(
      user,
      input.collectionId,
      input.positions.map((p) => p - 1),
    );
    if (!result.ok) return collectionFailure(result);
    const { removedCount, totalTracks } = result.value;
    if (removedCount === 0) return invalid("Nothing was removed; those positions are past the end of the playlist.");
    return { ok: true, summary: `Removed ${plural(removedCount, "song")} from the playlist (${totalTracks} left).`, data: result.value };
  },
};

export const PLAYLIST_TOOLS: readonly AssistantTool[] = [
  listMyPlaylistsTool,
  createPlaylistTool,
  searchSongsTool,
  addToPlaylistTool,
  saveCurrentSongTool,
  renamePlaylistTool,
  deletePlaylistTool,
  removeFromPlaylistTool,
];
