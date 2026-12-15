import { describe, expect, it } from "vitest";
import { IcyDemuxer, streamTitleOf } from "../../services/stations/icy";

/** A metadata block as an Icecast/SHOUTcast server sends it: one length byte (x16), then the text padded with NULs. */
function block(text: string): Buffer {
  const raw = Buffer.from(text, "utf8");
  const size = Math.ceil(raw.length / 16);
  const out = Buffer.alloc(1 + size * 16);
  out[0] = size;
  raw.copy(out, 1);
  return out;
}

/** `metaint` bytes of audio, a block, more audio...: what the server sends. */
function stream(metaint: number, parts: Array<string | null>): { bytes: Buffer; audio: Buffer } {
  const chunks: Buffer[] = [];
  const audio: Buffer[] = [];
  parts.forEach((title, i) => {
    const piece = Buffer.alloc(metaint, i + 1);
    audio.push(piece);
    chunks.push(piece, title === null ? Buffer.from([0]) : block(title));
  });
  return { bytes: Buffer.concat(chunks), audio: Buffer.concat(audio) };
}

function feed(demuxer: IcyDemuxer, bytes: Buffer, sizes: number[]): { audio: Buffer; titles: string[] } {
  const audio: Buffer[] = [];
  const titles: string[] = [];
  let at = 0;
  let i = 0;
  while (at < bytes.length) {
    const size = sizes[i++ % sizes.length];
    const out = demuxer.push(bytes.subarray(at, at + size));
    audio.push(...out.audio);
    titles.push(...out.titles);
    at += size;
  }
  return { audio: Buffer.concat(audio), titles };
}

describe("ICY metadata", () => {
  it("reads StreamTitle and leaves the other fields out", () => {
    expect(streamTitleOf("StreamTitle='Miles Davis - So What';StreamUrl='https://x';")).toBe("Miles Davis - So What");
    expect(streamTitleOf("StreamTitle='Guns N' Roses - Patience';")).toBe("Guns N' Roses - Patience");
    expect(streamTitleOf("StreamTitle='';")).toBeNull();
    expect(streamTitleOf("StreamUrl='x';")).toBeNull();
    expect(streamTitleOf("StreamTitle='  - ';\0\0")).toBeNull();
  });

  it("splits audio from metadata whatever the chunk boundaries", () => {
    const { bytes, audio } = stream(32, ["StreamTitle='A - One';", null, "StreamTitle='B - Two';"]);
    for (const sizes of [[1], [7, 3], [33], [bytes.length], [16, 17, 50]]) {
      const out = feed(new IcyDemuxer(32), bytes, sizes);
      expect(out.audio.equals(audio), `chunks of ${sizes}`).toBe(true);
      expect(out.titles, `chunks of ${sizes}`).toEqual(["A - One", "B - Two"]);
    }
  });

  it("reports a title once while the server repeats it", () => {
    const { bytes } = stream(8, ["StreamTitle='Same';", "StreamTitle='Same';", "StreamTitle='Next';"]);
    expect(feed(new IcyDemuxer(8), bytes, [5]).titles).toEqual(["Same", "Next"]);
  });

  it("passes everything through as audio without a metadata interval", () => {
    const demuxer = new IcyDemuxer(0);
    const out = demuxer.push(Buffer.from("abc"));
    expect(Buffer.concat(out.audio).toString()).toBe("abc");
    expect(out.titles).toEqual([]);
  });
});
