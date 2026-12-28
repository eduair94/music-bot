import { GuildQueue, QueryType, QueueRepeatMode, Track } from "discord-player";
import { DiscordPlayerService, hasSongOn, PlaylistEntry, QueueMetadata, youTubeVideoId } from "./discordPlayer";
import { radioSeedId, refillAiRadio } from "./radio";
import { isLiveStream, isPodcastTrack } from "./sourceQueries";

/**
 * Autoplay: when the queue is about to run out, queue a related song.
 *
 * Related songs come from the YouTube "Mix" of the current track
 * (watch?v=ID&list=RDID), listed with yt-dlp. youtubei.js parsing rots with
 * every YouTube change (it already broke playlists), while yt-dlp updates
 * itself on boot. The next song is fetched as soon as the last one starts,
 * so there is no silence between them.
 *
 * A radio session (services/radio.ts) steers this: every third pick is
 * seeded from the session's anchor songs so a station stays on genre, and an
 * AI radio asks Claude for the next batch before falling back to the mix.
 */

const MIN_SECONDS = 60;
const MAX_SECONDS = 12 * 60;
/** Lookups in flight, one per queue: whoever asks meanwhile gets the same answer. */
const pending = new WeakMap<GuildQueue, Promise<Track | null>>();

function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[\[(].*?[\])]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .slice(0, 24);
}

/** A YouTube video id to seed the mix from; non-YouTube tracks are matched by search. */
async function seedId(track: Track): Promise<string | null> {
  const direct = youTubeVideoId(track.url);
  if (direct) return direct;

  const player = DiscordPlayerService.getInstance().getPlayer();
  if (!player) return null;
  try {
    const result = await player.search(`${track.author} ${track.title}`, { searchEngine: QueryType.YOUTUBE_SEARCH });
    return youTubeVideoId(result.tracks[0]?.url);
  } catch {
    return null;
  }
}

/** The seed's YouTube "Mix" (watch?v=ID&list=RDID), listed with yt-dlp. */
function listMix(id: string) {
  return DiscordPlayerService.getInstance().listYouTubePlaylist(`https://www.youtube.com/watch?v=${id}&list=RD${id}`, 25);
}

/**
 * Mix entries worth offering after `seed`: not used by autoplay yet, not the
 * song playing, in the history or queued (by id or by title), 1-12 minutes.
 */
function freshEntries(queue: GuildQueue, seed: Track, entries: PlaylistEntry[], seen: ReadonlySet<string>): PlaylistEntry[] {
  const recentIds = new Set<string>();
  const recentTitles = new Set<string>();
  for (const t of [seed, queue.currentTrack, ...queue.history.tracks.toArray(), ...queue.tracks.toArray()]) {
    if (!t) continue;
    const vid = youTubeVideoId(t.url);
    if (vid) recentIds.add(vid);
    recentTitles.add(normalizeTitle(t.title));
  }
  const titles = new Set<string>();
  return entries.filter((entry) => {
    const title = normalizeTitle(entry.title);
    // Two uploads of one song in the same mix count once.
    if (seen.has(entry.id) || recentIds.has(entry.id) || recentTitles.has(title) || titles.has(title)) return false;
    if (entry.duration && (entry.duration < MIN_SECONDS || entry.duration > MAX_SECONDS)) return false;
    titles.add(title);
    return true;
  });
}

/** A mix entry as a playable track, through the seed's own YouTube extractor when it has one. */
function trackFor(queue: GuildQueue, seed: Track, entry: PlaylistEntry): Track {
  const service = DiscordPlayerService.getInstance();
  const extractor = seed.extractor?.identifier === service.getYouTubeExtractor()?.identifier
    ? seed.extractor
    : service.getYouTubeExtractor();
  return service.buildYouTubeTrack(entry, queue.player.client.user, extractor);
}

export async function findRelatedTrack(queue: GuildQueue, seed: Track): Promise<Track | null> {
  const session = (queue.metadata as QueueMetadata | undefined)?.radio;
  const currentId = await seedId(seed);
  const id = radioSeedId(session, currentId);
  if (session) session.picks++;
  if (!id) return null;

  const listing = await listMix(id);
  if (!listing) return null;

  const metadata = (queue.metadata || {}) as QueueMetadata;
  const seen = metadata.autoplaySeen ?? new Set<string>();
  metadata.autoplaySeen = seen;
  seen.add(id);

  const [candidate] = freshEntries(queue, seed, listing.entries, seen);
  if (!candidate) return null;

  seen.add(candidate.id);
  if (seen.size > 500) seen.clear();

  const track = trackFor(queue, seed, candidate);
  track.setMetadata({ autoplay: true });
  return track;
}

/**
 * Up to `count` songs related to `seed` (its YouTube mix), for a choice
 * rather than for autoplay: the songs are only listed, not queued, and not
 * marked as used, so autoplay may still play one of them later.
 */
export async function findRelatedTracks(queue: GuildQueue, seed: Track, count: number): Promise<Track[]> {
  if (count <= 0) return [];
  const id = await seedId(seed);
  if (!id) return [];
  const listing = await listMix(id);
  if (!listing) return [];
  const seen = ((queue.metadata || {}) as QueueMetadata).autoplaySeen ?? new Set<string>();
  return freshEntries(queue, seed, listing.entries, seen)
    .slice(0, count)
    .map((entry) => trackFor(queue, seed, entry));
}

export function isAutoplayTrack(track: Track | null | undefined): boolean {
  return Boolean((track?.metadata as { autoplay?: boolean } | null)?.autoplay);
}

/**
 * Somebody picked this song after autoplay lined it up (the winner of a vote,
 * a jump to it, "previous"): from then on it counts as asked for, and a new
 * request waits behind it (utils/playOverAutoplay.ts).
 */
export function markChosen(track: Track | null | undefined): void {
  if (isAutoplayTrack(track)) track!.setMetadata({ ...(track!.metadata as object), chosen: true });
}

/** Autoplay's own choice, which nobody picked since. */
export function isUnchosenPick(track: Track | null | undefined): boolean {
  return isAutoplayTrack(track) && !(track!.metadata as { chosen?: boolean }).chosen;
}

/** Go back to the last song, for a member who asked to. */
export async function playPrevious(queue: GuildQueue): Promise<void> {
  markChosen(queue.history.previousTrack);
  await queue.history.previous();
}

/**
 * If autoplay is on and nothing is queued after the current song, queue one
 * related song now. Returns that song, or null when there is none or it could
 * not be started. Safe to call repeatedly: one lookup per queue at a time,
 * and a call made while it runs gets its result (the song that starts it may
 * be skipped before the lookup is back, and the caller asking then must not
 * be told that nothing is coming).
 */
export async function ensureAutoplayNext(queue: GuildQueue): Promise<Track | null> {
  const metadata = (queue.metadata || {}) as QueueMetadata;
  // A guess-the-song game runs dry between rounds on purpose, and listen
  // along waits for the member's next Spotify song: never fill them.
  if (!metadata.autoplay || metadata.guessGame || metadata.follow || queue.deleted) return null;
  if (queue.repeatMode !== QueueRepeatMode.OFF) return null;
  if (queue.tracks.size > 0) return null;

  const seed = queue.currentTrack ?? metadata.currentTrack ?? queue.history.previousTrack;
  if (!seed) return null;
  // A station, a live stream or a podcast episode is no song to find related music for.
  if (isLiveStream(seed) || isPodcastTrack(seed)) return null;

  const running = pending.get(queue);
  if (running) return running;
  const lookup = queueRelated(queue, metadata, seed).finally(() => pending.delete(queue));
  pending.set(queue, lookup);
  return lookup;
}

/** The lookup itself: add a related song (an AI radio: its next batch) and make sure it plays. Never throws. */
async function queueRelated(queue: GuildQueue, metadata: QueueMetadata, seed: Track): Promise<Track | null> {
  try {
    if (metadata.radio?.kind === "ai") {
      const batch = await refillAiRadio(queue);
      if (batch?.length) return (await startIfRanDry(queue)) ? batch[0] : null;
    }
    // Autoplay may be off by the time a lookup is back (Stop on a 24/7 server
    // turns it off and keeps the queue): what it found must not start music.
    if (!metadata.autoplay) return null;
    const next = await findRelatedTrack(queue, seed);
    if (!next || !metadata.autoplay || queue.deleted || queue.tracks.size > 0 || metadata.guessGame) return null;
    queue.addTrack(next);
    console.log(`[Autoplay] ➕ ${queue.guild.name}: ${next.title}`);
    return (await startIfRanDry(queue)) ? next : null;
  } catch (error) {
    console.error("[Autoplay] Lookup failed:", error);
    return null;
  }
}

/** The queue may have run dry while we were looking: start it then. False when it could not start. */
async function startIfRanDry(queue: GuildQueue): Promise<boolean> {
  if (hasSongOn(queue)) return true;
  try {
    await queue.node.play();
    return true;
  } catch (error) {
    console.error("[Autoplay] Could not start:", error);
    return false;
  }
}
