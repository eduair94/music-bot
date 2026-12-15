/**
 * ICY metadata: what an Icecast or SHOUTcast station says it is playing.
 *
 * Asked with the request header `Icy-MetaData: 1`, such a server answers with
 * `icy-metaint: N` and then sends N bytes of audio, one length byte L, L x 16
 * bytes of text (`StreamTitle='Artist - Title';StreamUrl='…';`, padded with
 * NULs), N bytes of audio again, and so on. The audio has to be taken out
 * before FFmpeg reads it; the text gives the panel the song on air.
 */

/** The StreamTitle of a metadata block, or null when it names nothing. */
export function streamTitleOf(text: string): string | null {
  const match = /StreamTitle='(.*?)';(?=\s*(?:[A-Za-z]+=|\0|$))/s.exec(text.replace(/\0+$/g, ""));
  const title = match?.[1].replace(/\s+/g, " ").trim() ?? "";
  // Some stations send a lone separator between songs or during ads.
  return /[\p{L}\p{N}]/u.test(title) ? title : null;
}

/** Splits a station's bytes into audio and the titles found in between. */
export class IcyDemuxer {
  /** Audio bytes left before the next metadata block. */
  private untilMeta: number;
  /** Text bytes still to read of the block in progress (-1: its length byte is next). */
  private metaLeft = -1;
  private meta: Uint8Array[] = [];
  private lastTitle: string | null = null;

  /** `metaint`: the server's `icy-metaint` (0 or less: no metadata, all audio). */
  constructor(private readonly metaint: number) {
    this.untilMeta = metaint;
  }

  /** The chunk's audio, in one piece, and the titles found in it. */
  push(chunk: Buffer): { audio: Buffer; titles: string[] } {
    const audio: Buffer[] = [];
    const titles: string[] = [];
    if (!(this.metaint > 0)) return { audio: chunk, titles };
    let at = 0;
    while (at < chunk.length) {
      if (this.untilMeta > 0) {
        const take = Math.min(this.untilMeta, chunk.length - at);
        audio.push(chunk.subarray(at, at + take));
        this.untilMeta -= take;
        at += take;
        continue;
      }
      if (this.metaLeft < 0) {
        this.metaLeft = chunk[at] * 16;
        at += 1;
      } else {
        const take = Math.min(this.metaLeft, chunk.length - at);
        if (take > 0) this.meta.push(new Uint8Array(chunk.subarray(at, at + take)));
        this.metaLeft -= take;
        at += take;
      }
      if (this.metaLeft === 0) {
        const title = streamTitleOf(Buffer.concat(this.meta).toString("utf8"));
        if (title && title !== this.lastTitle) titles.push(title);
        if (title) this.lastTitle = title;
        this.meta = [];
        this.metaLeft = -1;
        this.untilMeta = this.metaint;
      }
    }
    return { audio: joined(audio), titles };
  }
}

/** The parts as one buffer (the part itself when there is one). */
function joined(parts: Buffer[]): Buffer {
  if (parts.length === 1) return parts[0];
  const out = Buffer.allocUnsafe(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
