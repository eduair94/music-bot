/**
 * M3U / M3U8 and PLS playlist files, as radio sites and music archives hand
 * them out: a list of stream or file addresses, sometimes with a title and a
 * length each. HLS playlists (also .m3u8) describe segments of one stream,
 * not a list of them: they are recognised and refused (FFmpeg reads our
 * audio from a pipe, which cannot follow them; see services/stations).
 *
 * Pure: no player, no network.
 */

export interface PlaylistFileEntry {
  url: string;
  /** "" when the file names none. */
  title: string;
  /** Seconds; null when unknown or the entry says it is endless (-1). */
  durationSec: number | null;
}

/** The longest file read; real playlist files are a few KB. */
export const MAX_PLAYLIST_FILE_BYTES = 512 * 1024;

/** An HLS media or master playlist rather than a list of streams. */
export function isHlsPlaylist(text: string): boolean {
  return /^#EXT-X-(TARGETDURATION|STREAM-INF|MEDIA-SEQUENCE|VERSION|KEY|MAP|INDEPENDENT-SEGMENTS)\b/m.test(text);
}

function absolute(address: string, base: string): string | null {
  try {
    const url = new URL(address.trim(), base);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

const seconds = (value: string | undefined): number | null => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};

function parseM3u(text: string, base: string): PlaylistFileEntry[] {
  const entries: PlaylistFileEntry[] = [];
  let pending: { title: string; durationSec: number | null } | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#")) {
      // #EXTINF:<seconds>[ attributes],<title>
      const info = line.match(/^#EXTINF:\s*(-?[\d.]+)[^,]*,(.*)$/i);
      if (info) pending = { title: info[2].trim(), durationSec: seconds(info[1]) };
      continue;
    }
    const url = absolute(line, base);
    if (url) entries.push({ url, title: pending?.title ?? "", durationSec: pending?.durationSec ?? null });
    pending = null;
  }
  return entries;
}

function parsePls(text: string, base: string): PlaylistFileEntry[] {
  const fields = new Map<string, string>();
  for (const raw of text.split(/\r?\n/)) {
    const match = raw.trim().match(/^(File|Title|Length)(\d+)\s*=\s*(.*)$/i);
    if (match) fields.set(`${match[1].toLowerCase()}${Number(match[2])}`, match[3].trim());
  }
  const numbers = [...fields.keys()]
    .filter((key) => key.startsWith("file"))
    .map((key) => Number(key.slice(4)))
    .sort((a, b) => a - b);
  return numbers.flatMap((n) => {
    const url = absolute(fields.get(`file${n}`) ?? "", base);
    return url ? [{ url, title: fields.get(`title${n}`) ?? "", durationSec: seconds(fields.get(`length${n}`)) }] : [];
  });
}

/**
 * The entries of a playlist file fetched from `base` (relative addresses are
 * resolved against it). PLS when it says `[playlist]` or has File1=, M3U
 * otherwise. Throws for an HLS playlist; empty when it names nothing (a web
 * page served under a playlist's name is markup, not addresses).
 */
export function parsePlaylistFile(text: string, base: string): PlaylistFileEntry[] {
  const body = text.replace(/^\uFEFF/, "");
  if (isHlsPlaylist(body)) throw new Error("an HLS stream playlist, not a list of streams");
  if (/^\s*</.test(body)) return [];
  return /^\s*\[playlist\]/im.test(body) || /^\s*File\d+\s*=/im.test(body) ? parsePls(body, base) : parseM3u(body, base);
}

/** A title for a playlist file that names none of its entries: its file name without the extension. */
export function nameOfPlaylistFile(address: string): string {
  try {
    const file = decodeURIComponent(new URL(address).pathname.split("/").filter(Boolean).pop() ?? "");
    return file.replace(/\.(m3u8?|pls)$/i, "").replace(/[-_]+/g, " ").trim() || new URL(address).hostname;
  } catch {
    return address;
  }
}
