import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkYtDlpVersion, installedYtDlp, isOldBuild, startYtDlpUpdates, updateEveryMs, updateYtDlp } from "../../services/ytdlpUpdater";

const HOUR = 60 * 60 * 1000;
/** From the start of the bot to the first update. */
const FIRST = 10 * 60 * 1000;
/** The bot starts two days after the build of 2026.12.06. */
const START = Date.parse("2026-12-08T00:00:00Z");

/** A container whose yt-dlp reports `versions` in turn, and whose updater ends as `update` says. */
function container(versions: (string | Error)[], update: () => Promise<string> = async () => "") {
  return vi.fn(async (file: string) => {
    if (file === "update-ytdlp") return update();
    const next = versions.length > 1 ? versions.shift()! : versions[0];
    if (next instanceof Error) throw next;
    return next;
  });
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("how often yt-dlp is refreshed", () => {
  it("is what the image asks for", () => {
    expect(updateEveryMs({ YTDLP_UPDATE_HOURS: "24" })).toBe(24 * HOUR);
    expect(updateEveryMs({ YTDLP_UPDATE_HOURS: "6" })).toBe(6 * HOUR);
  });

  it("is never outside the image, which is the only place that says how often", () => {
    expect(updateEveryMs({})).toBeNull();
  });

  it("is never on a host that keeps the build it was given", () => {
    expect(updateEveryMs({ YTDLP_UPDATE_HOURS: "24", YTDLP_SKIP_UPDATE: "1" })).toBeNull();
  });

  it.each(["0", "-3", "soon", ""])("is never when the hours are %j", (hours) => {
    expect(updateEveryMs({ YTDLP_UPDATE_HOURS: hours })).toBeNull();
  });

  it("is at least once a week: a longer wait would not fit in a timer", () => {
    expect(updateEveryMs({ YTDLP_UPDATE_HOURS: "100000" })).toBe(7 * 24 * HOUR);
  });
});

describe("the yt-dlp build in use", () => {
  it("is the one yt-dlp reports", async () => {
    await expect(checkYtDlpVersion(container(["2026.12.06.003813"]))).resolves.toBe("2026.12.06.003813");
    expect(installedYtDlp()).toBe("2026.12.06.003813");
  });

  it("is unknown when yt-dlp cannot be run", async () => {
    await expect(checkYtDlpVersion(container([new Error("spawn yt-dlp ENOENT")]))).resolves.toBeNull();
    expect(installedYtDlp()).toBeNull();
  });
});

describe("an update of yt-dlp", () => {
  it("runs the image's updater and tells the build before from the one after", async () => {
    const run = container(["2026.12.06.003813", "2026.12.07.232410"]);

    await expect(updateYtDlp(run)).resolves.toEqual({ before: "2026.12.06.003813", after: "2026.12.07.232410" });

    expect(run.mock.calls.map(([file]) => file)).toEqual(["yt-dlp", "update-ytdlp", "yt-dlp"]);
    expect(installedYtDlp()).toBe("2026.12.07.232410");
  });

  it("fails when the updater does", async () => {
    const run = container(["2026.12.06.003813"], async () => {
      throw new Error("Could not fetch URL");
    });

    await expect(updateYtDlp(run)).rejects.toThrow("Could not fetch URL");
  });
});

describe("the age of a build", () => {
  it("is read from its version; one that cannot be read counts as old", () => {
    const now = Date.parse("2026-12-27T12:00:00Z");
    expect(isOldBuild("2026.12.22.232701", now)).toBe(false);
    expect(isOldBuild("2026.12.18.232715", now)).toBe(true);
    expect(isOldBuild(null, now)).toBe(true);
    expect(isOldBuild("nightly", now)).toBe(true);
  });
});

describe("the bot keeping yt-dlp current", () => {
  const updates = (run: ReturnType<typeof container>) => run.mock.calls.filter(([file]) => file === "update-ytdlp").length;

  it("updates an old build as soon as the bot starts", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-27T12:00:00Z") });
    const run = container(["2026.12.06.003813", "2026.12.06.003813", "2026.12.26.232410"]);

    const stop = startYtDlpUpdates({ env: { YTDLP_UPDATE_HOURS: "24" }, run });
    await vi.advanceTimersByTimeAsync(0);

    expect(updates(run)).toBe(1);
    expect(installedYtDlp()).toBe("2026.12.26.232410");
    stop!();
  });

  it("updates it each time the wait is over", async () => {
    vi.useFakeTimers({ now: START });
    const run = container(["2026.12.06.003813", "2026.12.06.003813", "2026.12.07.232410", "2026.12.07.232410", "2026.12.08.231907"]);

    const stop = startYtDlpUpdates({ env: { YTDLP_UPDATE_HOURS: "24" }, run });
    // The first one leaves the start of the bot, and the music coming back, alone.
    await vi.advanceTimersByTimeAsync(FIRST - 1);
    expect(updates(run)).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(installedYtDlp()).toBe("2026.12.07.232410");

    await vi.advanceTimersByTimeAsync(24 * HOUR - 1);
    expect(installedYtDlp()).toBe("2026.12.07.232410");
    await vi.advanceTimersByTimeAsync(1);
    expect(installedYtDlp()).toBe("2026.12.08.231907");

    stop!();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("carries on after an update that failed", async () => {
    vi.useFakeTimers({ now: START });
    let online = false;
    const run = container(["2026.12.06.003813", "2026.12.06.003813", "2026.12.06.003813", "2026.12.08.231907"], async () => {
      if (!online) throw new Error("Command failed: update-ytdlp\n  WARNING: Retrying (Retry(total=4)) after connection broken\nERROR: Could not fetch URL\n");
      return "";
    });

    const stop = startYtDlpUpdates({ env: { YTDLP_UPDATE_HOURS: "24" }, run });
    await vi.advanceTimersByTimeAsync(FIRST);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("Could not fetch URL"));
    // pip prints each retry before the reason: only the reason is logged.
    expect(console.warn).not.toHaveBeenCalledWith(expect.stringContaining("Retrying"));

    online = true;
    await vi.advanceTimersByTimeAsync(24 * HOUR);
    expect(installedYtDlp()).toBe("2026.12.08.231907");
    stop!();
  });

  it("gives each bot of the fleet its own moment, so they do not all build at once", async () => {
    vi.useFakeTimers({ now: START });
    const run = container(["2026.12.06.003813"]);

    const stop = startYtDlpUpdates({ env: { YTDLP_UPDATE_HOURS: "24" }, run, instance: 3 });
    await vi.advanceTimersByTimeAsync(FIRST);
    expect(updates(run)).toBe(0);

    await vi.advanceTimersByTimeAsync(20 * 60 * 1000);
    expect(run).toHaveBeenCalledWith("update-ytdlp");
    stop!();
  });

  it("does nothing where yt-dlp is not the bot's to update", () => {
    vi.useFakeTimers({ now: START });
    const run = container(["2026.12.06.003813"]);

    expect(startYtDlpUpdates({ env: {}, run })).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("an update that is taking long", () => {
  it("is left to finish: stopping pip half-way could leave no yt-dlp at all", async () => {
    const run = container(["2026.12.06.003813"]);

    await updateYtDlp(run);

    const [, , options] = run.mock.calls.find(([file]) => file === "update-ytdlp")!;
    expect(options?.timeout).toBeUndefined();
  });

  it("is not joined by a second one", async () => {
    vi.useFakeTimers({ now: START });
    const run = container(["2026.12.06.003813"], () => new Promise<string>(() => undefined));

    const stop = startYtDlpUpdates({ env: { YTDLP_UPDATE_HOURS: "1" }, run });
    await vi.advanceTimersByTimeAsync(3 * HOUR);

    expect(run.mock.calls.filter(([file]) => file === "update-ytdlp")).toHaveLength(1);
    stop!();
  });
});
