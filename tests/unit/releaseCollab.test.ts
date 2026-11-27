import { describe, expect, it } from "vitest";
import { ReleaseNotifier } from "../../services/releases/notifier";
import { ReleaseWatcher } from "../../services/releases/watcher";
import { DEFAULT_FILTERS, type ArtistSummary, type ReleaseSummary } from "../../shared/releases";
import { FakeReleaseSource } from "./helpers/fakeReleaseSource";
import { FakeTransport } from "./helpers/fakeTransport";
import { MemoryReleaseStore } from "./helpers/memoryReleaseStore";

const A: ArtistSummary = { id: "4q3ewBCX7sLwd24euuV69X", name: "Bad Bunny", image: null, verified: true };
const B: ArtistSummary = { id: "06HL4z0CvFAxyc27GXpf02", name: "Taylor Swift", image: null, verified: true };

/** Discography lists from the real API carry no artists (see tests/fixtures/releases/artist-singles.json). */
const single = (n: number, date: string): ReleaseSummary => ({
  id: String(n).padStart(22, "s"),
  name: `Collab ${n}`,
  type: "SINGLE",
  date,
  precision: "DAY",
  cover: { small: null, medium: null, large: null },
  url: `https://open.spotify.com/album/${String(n).padStart(22, "s")}`,
  trackCount: 1,
  artists: []
});

describe("collab between two followed artists (real payload shape)", () => {
  it("alerts the followers of both artists, once per person", async () => {
    let now = new Date("2026-11-27T12:00:00Z");
    const store = new MemoryReleaseStore();
    const source = new FakeReleaseSource();
    const transport = new FakeTransport();
    const notifier = new ReleaseNotifier({ store, transport, now: () => now });
    const watcher = new ReleaseWatcher({ store, source, sink: notifier, freshPerMin: 60, now: () => now, random: () => 0.5 });

    const follow = (user: string, artist: ArtistSummary) =>
      store.addFollow({ ownerType: "user", ownerId: user, artistId: artist.id, artistName: artist.name, artistImage: null, filters: { ...DEFAULT_FILTERS }, muted: false, createdBy: user });
    await follow("u1", A);
    await follow("u2", B);
    await follow("u3", A);
    await follow("u3", B);
    for (const artist of [A, B]) {
      await store.ensureTracked(artist, now);
      source.countsById.set(artist.id, { albums: 0, singles: 0, compilations: 0 });
      source.latestById.set(artist.id, { albums: [], singles: [] });
    }
    await watcher.tick(); // baseline both

    now = new Date(now.getTime() + 3600_000);
    const collab = single(1, "2026-11-27T00:00:00Z");
    for (const artist of [A, B]) {
      source.countsById.set(artist.id, { albums: 0, singles: 1, compilations: 0 });
      source.latestById.set(artist.id, { albums: [], singles: [collab] });
    }
    await watcher.tick();

    const dmsTo = (user: string) => transport.dms.filter((d) => d.userId === user).length;
    expect(dmsTo("u1")).toBe(1);
    expect(dmsTo("u2")).toBe(1);
    expect(dmsTo("u3")).toBe(1);
  });
});
