import type { FollowView } from "@/lib/releases";
import type { ArtistSummary, ReleaseSummary } from "../../../../../shared/releases";
import type { InboxItem } from "./useReleases";

/** Demo-mode fixtures: made-up artists and releases, no real covers. */

const day = (n: number) => new Date(Date.now() - n * 24 * 3600_000).toISOString();

const release = (id: string, name: string, type: ReleaseSummary["type"], daysAgo: number, artist: { id: string; name: string }): ReleaseSummary => ({
  id: id.padEnd(22, "0"),
  name,
  type,
  date: day(daysAgo),
  precision: "DAY",
  cover: { small: null, medium: null, large: null },
  url: "#",
  trackCount: type === "ALBUM" ? 12 : 1,
  artists: [artist]
});

const ARTISTS: ArtistSummary[] = [
  { id: "demoA".padEnd(22, "a"), name: "The Night Owls", image: null, verified: true },
  { id: "demoB".padEnd(22, "b"), name: "Velvet Static", image: null, verified: true },
  { id: "demoC".padEnd(22, "c"), name: "Juno Park", image: null, verified: false },
  { id: "demoD".padEnd(22, "d"), name: "Coastline Radio", image: null, verified: true }
];

export function demoFollows(): FollowView[] {
  return ARTISTS.slice(0, 3).map((a, i) => ({
    artistId: a.id,
    artistName: a.name,
    artistImage: a.image,
    filters: { albums: true, singles: true, compilations: false, features: i === 1 },
    muted: i === 2,
    createdAt: day(30 + i),
    latest: release(`demoR${i}`, ["Midnight Signal", "Low Tide (Live)", "Paper Moons"][i], i === 0 ? "ALBUM" : "SINGLE", 3 + i * 9, { id: a.id, name: a.name })
  }));
}

export function demoInbox(): InboxItem[] {
  return demoFollows()
    .filter((f) => f.latest)
    .map((f, i) => ({
      release: { ...f.latest!, kind: "release" as const, artistIds: [f.artistId], variants: 0 },
      createdAt: day(3 + i * 9)
    }));
}

export function demoSearch(q: string): ArtistSummary[] {
  const needle = q.trim().toLowerCase();
  return ARTISTS.filter((a) => a.name.toLowerCase().includes(needle));
}
