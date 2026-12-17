/**
 * Links to audio on any web server: a file (mp3, flac, wav, ogg, opus, m4a,
 * aac…), a radio stream, or a playlist file that names them (M3U, M3U8 that
 * is no HLS, PLS). services/webAudio/extractor.ts plays them over plain HTTP
 * (services/httpAudioStream.ts: public addresses only). Every web link that
 * is no music service's goes there (services/musicServices.ts isDirectLink).
 *
 * Which link is which is known for sure only once the server answers; the
 * file extension is a good guess, used where a link is judged without asking
 * its server (a playlist file saved in a collection is read again when it
 * plays).
 *
 * Pure: no player, no network.
 */

export const WEB_AUDIO_QUERY_TYPE = "bypassWebAudio";
export const WEB_AUDIO_EXTRACTOR_ID = "com.bypass.webaudio";

export const AUDIO_FILE_EXTENSIONS = ["mp3", "flac", "wav", "wave", "ogg", "oga", "opus", "m4a", "aac", "weba", "webm", "mka", "aiff", "aif", "alac", "wma", "mp2", "mpga"] as const;
export const PLAYLIST_FILE_EXTENSIONS = ["m3u", "m3u8", "pls"] as const;

export type WebAudioLinkKind = "file" | "playlist";

/**
 * Why a direct link gave nothing to play:
 *  - `notAudio`: the server sent a web page or other non-audio content;
 *  - `hls`: an HLS (video streaming) playlist;
 *  - `unreachable`: the server did not answer, or answered with an error;
 *  - `empty`: a playlist file that names no stream.
 */
export type WebAudioRefusal = "notAudio" | "hls" | "unreachable" | "empty";

function extensionOf(text: string): string | null {
  try {
    const url = new URL(text.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.pathname.match(/\.([a-z0-9]{2,5})$/i)?.[1].toLowerCase() ?? null;
  } catch {
    return null;
  }
}

/** What a link's extension says it is: an audio file, a playlist file, or neither (null). */
export function webAudioLinkKind(text: string | null | undefined): WebAudioLinkKind | null {
  const extension = extensionOf(text ?? "");
  if (!extension) return null;
  if ((AUDIO_FILE_EXTENSIONS as readonly string[]).includes(extension)) return "file";
  if ((PLAYLIST_FILE_EXTENSIONS as readonly string[]).includes(extension)) return "playlist";
  return null;
}

/** Whether a link names an audio or playlist file by its extension. */
export function isWebAudioLink(text: string | null | undefined): boolean {
  return webAudioLinkKind(text) !== null;
}

/** Content types of playlist files (M3U, PLS). */
export function isPlaylistContentType(contentType: string | null | undefined): boolean {
  return /mpegurl|x-scpls|pls\+xml/i.test(contentType ?? "");
}
