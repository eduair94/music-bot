import { spawn } from "child_process";
import { FFmpeg } from "@discord-player/ffmpeg";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DownloadBuffer } from "../../services/ytdlpStream";

/** discord-player's real FFmpeg stream, around a program that stands in for FFmpeg. */
function ffmpegRunning(script: string) {
  vi.spyOn(FFmpeg, "spawn").mockReturnValue(spawn(process.execPath, ["-e", script]) as never);
  const stream = new FFmpeg();
  const child = stream.process;
  const open = () => [child.stdin, child.stdout].filter((pipe) => (pipe as any)._handle).length;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  return { stream, open, exited };
}

afterEach(() => void vi.restoreAllMocks());

describe("the pipes of a song's FFmpeg", () => {
  it("are closed when the song is skipped, with the download", async () => {
    const { stream, open, exited } = ffmpegRunning("setInterval(() => {}, 1000)");
    const download = new DownloadBuffer({ highWaterMark: 1024 });
    download.pipe(stream as never);
    download.write("audio");
    expect(open()).toBe(2);
    stream.destroy();
    await exited;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(download.destroyed).toBe(true);
    expect(open()).toBe(0);
  });

  it("are closed when the song is skipped in its last seconds, when FFmpeg already has the whole file", async () => {
    const { stream, open, exited } = ffmpegRunning("process.stdin.resume(); setInterval(() => {}, 1000)");
    const download = new DownloadBuffer({ highWaterMark: 1024 });
    download.pipe(stream as never);
    download.end("audio");
    await vi.waitFor(() => expect(open()).toBe(1), 4000);
    stream.destroy();
    await exited;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(open()).toBe(0);
  });

  it("still give the last of a song whose FFmpeg already ended", async () => {
    const { stream, exited } = ffmpegRunning("process.stdin.resume(); process.stdin.on('end', () => process.stdout.write('x'.repeat(100000)))");
    const download = new DownloadBuffer({ highWaterMark: 1024 });
    // A player that has not asked for the last of it when FFmpeg is gone.
    let late = false;
    let heard = "";
    const read = () => {
      for (let chunk = stream.read(); late && chunk; chunk = stream.read()) heard += chunk;
    };
    stream.on("readable", () => late && read());
    const ended = new Promise<void>((resolve) => stream.on("end", resolve));
    download.pipe(stream as never);
    download.end("audio");
    await exited;
    await new Promise((resolve) => setTimeout(resolve, 50));
    late = true;
    read();
    await ended;
    expect(heard).toHaveLength(100_000);
  });
});
