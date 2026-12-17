import { PassThrough, Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { FadeTransform, gainNow, withFade } from "../../services/crossfade";
import { applyGainRamp, crossfadeSeconds, fadeGain, MAX_CROSSFADE_SECONDS, OVERRUN_GRACE_MS } from "../../services/crossfade/logic";

vi.mock("../../services/discordPlayer", () => ({ isGuessGameQueue: () => false }));

const FADE = 5_000;
const SONG = 200_000;

function pcm(values: number[]): Buffer {
  const buffer = Buffer.alloc(values.length * 2);
  values.forEach((v, i) => buffer.writeInt16LE(v, i * 2));
  return buffer;
}
const samples = (buffer: Buffer) => Array.from({ length: buffer.length / 2 }, (_, i) => buffer.readInt16LE(i * 2));

async function collect(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

describe("crossfadeSeconds", () => {
  it("holds the setting to 0..12 whole seconds, anything else off", () => {
    expect(crossfadeSeconds(4)).toBe(4);
    expect(crossfadeSeconds(4.6)).toBe(5);
    expect(crossfadeSeconds(60)).toBe(MAX_CROSSFADE_SECONDS);
    expect(crossfadeSeconds(-3)).toBe(0);
    expect(crossfadeSeconds(undefined)).toBe(0);
    expect(crossfadeSeconds("6")).toBe(0);
  });
});

describe("fadeGain", () => {
  it("is full volume when crossfade is off", () => {
    expect(fadeGain(0, SONG, 0)).toBe(1);
    expect(fadeGain(SONG - 10, SONG, 0)).toBe(1);
  });

  it("fades in from silence over the first seconds", () => {
    expect(fadeGain(0, SONG, FADE)).toBe(0);
    expect(fadeGain(FADE / 2, SONG, FADE)).toBeCloseTo(Math.SQRT1_2, 5);
    expect(fadeGain(FADE, SONG, FADE)).toBe(1);
    expect(fadeGain(SONG / 2, SONG, FADE)).toBe(1);
  });

  it("fades out to silence over the last seconds", () => {
    expect(fadeGain(SONG - FADE, SONG, FADE)).toBe(1);
    expect(fadeGain(SONG - FADE / 2, SONG, FADE)).toBeCloseTo(Math.SQRT1_2, 5);
    expect(fadeGain(SONG, SONG, FADE)).toBe(0);
  });

  it("rises steadily through the fade-in and falls steadily through the fade-out", () => {
    const up = [0, 1000, 2000, 3000, 4000, 5000].map((p) => fadeGain(p, SONG, FADE));
    const down = [0, 1000, 2000, 3000, 4000, 5000].map((p) => fadeGain(SONG - FADE + p, SONG, FADE));
    up.slice(1).forEach((g, i) => expect(g).toBeGreaterThan(up[i]));
    down.slice(1).forEach((g, i) => expect(g).toBeLessThan(down[i]));
  });

  it("goes back to full volume when a song plays on past its stated length", () => {
    expect(fadeGain(SONG + OVERRUN_GRACE_MS / 2, SONG, FADE)).toBe(0);
    expect(fadeGain(SONG + OVERRUN_GRACE_MS + 1, SONG, FADE)).toBe(1);
  });

  it("only fades in on a live stream (no length)", () => {
    expect(fadeGain(0, 0, FADE)).toBe(0);
    expect(fadeGain(FADE, 0, FADE)).toBe(1);
    expect(fadeGain(10 * 60_000, 0, FADE)).toBe(1);
  });

  it("fades a short song over at most a quarter of it each way", () => {
    expect(fadeGain(2_000, 8_000, FADE)).toBe(1);
    expect(fadeGain(6_000, 8_000, FADE)).toBe(1);
    expect(fadeGain(1_000, 8_000, FADE)).toBeCloseTo(Math.SQRT1_2, 5);
  });
});

describe("applyGainRamp", () => {
  it("leaves full volume untouched", () => {
    const buffer = pcm([1000, -1000, 32767, -32768]);
    applyGainRamp(buffer, 1, 1);
    expect(samples(buffer)).toEqual([1000, -1000, 32767, -32768]);
  });

  it("slides from one gain to the next across the chunk", () => {
    const buffer = pcm([10000, 10000, 10000, 10000]);
    applyGainRamp(buffer, 0, 1);
    expect(samples(buffer)).toEqual([0, 2500, 5000, 7500]);
  });

  it("silences at gain 0", () => {
    const buffer = pcm([12345, -12345]);
    applyGainRamp(buffer, 0, 0);
    expect(samples(buffer)).toEqual([0, 0]);
  });
});

describe("FadeTransform", () => {
  it("scales the audio by the gain asked for, chunk by chunk", async () => {
    const gains = [0.5, 0.5];
    const fade = new FadeTransform(() => gains.shift() ?? 1);
    const out = collect(fade);
    fade.write(pcm([1000, 1000]));
    fade.write(pcm([2000, 2000]));
    fade.end();
    expect(samples(await out)).toEqual([500, 500, 1000, 1000]);
  });

  it("keeps samples whole when a chunk ends half-way through one", async () => {
    const fade = new FadeTransform(() => 0.5);
    const out = collect(fade);
    const whole = pcm([1000, 2000]);
    fade.write(whole.subarray(0, 3));
    fade.write(whole.subarray(3));
    fade.end();
    expect(samples(await out)).toEqual([500, 1000]);
  });

  it("plays at full volume when the gain cannot be read", async () => {
    const fade = new FadeTransform(() => {
      throw new Error("queue gone");
    });
    const out = collect(fade);
    fade.end(pcm([1234]));
    expect(samples(await out)).toEqual([1234]);
  });
});

describe("withFade", () => {
  it("ends when the source ends", async () => {
    const source = new PassThrough();
    const fade = withFade(source, () => 1);
    const out = collect(fade);
    source.end(pcm([1, 2, 3]));
    expect(samples(await out)).toEqual([1, 2, 3]);
  });

  it("passes the source's error on, so the player still reports a failed download", async () => {
    const source = new PassThrough();
    const fade = withFade(source, () => 1);
    const failed = new Promise<Error>((resolve) => fade.on("error", resolve));
    source.destroy(new Error("HTTP Error 403"));
    expect((await failed).message).toBe("HTTP Error 403");
  });

  it("is torn down, without an error, when the source is", async () => {
    const source = new PassThrough();
    const fade = withFade(source, () => 1);
    const onError = vi.fn();
    fade.on("error", onError);
    const closed = new Promise((resolve) => fade.on("close", resolve));
    source.destroy();
    await closed;
    expect(onError).not.toHaveBeenCalled();
  });

  it("tears the source (and the download behind it) down when the player drops the stream", async () => {
    const source = new PassThrough();
    const fade = withFade(source, () => 1);
    const closed = new Promise((resolve) => source.on("close", resolve));
    fade.destroy();
    await closed;
    expect(source.destroyed).toBe(true);
  });
});

describe("gainNow", () => {
  const track = { id: "t" };
  const queueAt = (positionMs: number, over: Partial<{ deleted: boolean; currentTrack: unknown }> = {}) =>
    ({ deleted: false, currentTrack: track, node: { playbackTime: positionMs, estimatedDuration: SONG }, ...over }) as any;

  it("follows the song's position", () => {
    expect(gainNow(queueAt(0), track as any, FADE)).toBe(0);
    expect(gainNow(queueAt(SONG / 2), track as any, FADE)).toBe(1);
  });

  it("is full volume once another song is current or the queue is gone", () => {
    expect(gainNow(queueAt(0, { currentTrack: { id: "other" } }), track as any, FADE)).toBe(1);
    expect(gainNow(queueAt(0, { deleted: true }), track as any, FADE)).toBe(1);
  });
});
