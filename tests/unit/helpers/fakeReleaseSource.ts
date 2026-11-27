import type { AlbumDate, ReleaseSource } from "../../../services/releases/api";
import type { ArtistSummary, DiscographyCounts, ReleaseSummary } from "../../../shared/releases";

/** Scriptable ReleaseSource: set the maps, read `calls` afterwards. */
export class FakeReleaseSource implements ReleaseSource {
  artists = new Map<string, ArtistSummary>();
  countsById = new Map<string, DiscographyCounts>();
  latestById = new Map<string, { albums: ReleaseSummary[]; singles: ReleaseSummary[] }>();
  appearsOnById = new Map<string, ReleaseSummary[]>();
  datesById = new Map<string, AlbumDate>();
  preReleaseById = new Map<string, ReleaseSummary>();
  /** Thrown (once) by the next call. */
  failNext: Error | null = null;
  /** Thrown by every call about this artist. */
  failFor = new Map<string, Error>();
  calls: string[] = [];

  private maybeFail(artistId?: string): void {
    if (artistId && this.failFor.has(artistId)) throw this.failFor.get(artistId)!;
    if (this.failNext) {
      const error = this.failNext;
      this.failNext = null;
      throw error;
    }
  }

  async searchArtists(query: string, _limit?: number, _timeoutMs?: number): Promise<ArtistSummary[]> {
    this.calls.push(`search:${query}`);
    this.maybeFail();
    const q = query.toLowerCase();
    return [...this.artists.values()].filter((a) => a.name.toLowerCase().includes(q));
  }

  async artist(artistId: string): Promise<ArtistSummary | null> {
    this.calls.push(`artist:${artistId}`);
    this.maybeFail();
    return this.artists.get(artistId) ?? null;
  }

  async counts(artistId: string): Promise<DiscographyCounts | null> {
    this.calls.push(`counts:${artistId}`);
    this.maybeFail(artistId);
    return this.countsById.get(artistId) ?? null;
  }

  async latest(artistId: string, list: "albums" | "singles"): Promise<ReleaseSummary[]> {
    this.calls.push(`latest:${list}:${artistId}`);
    this.maybeFail(artistId);
    return this.latestById.get(artistId)?.[list] ?? [];
  }

  async appearsOn(artistId: string): Promise<ReleaseSummary[]> {
    this.calls.push(`appearsOn:${artistId}`);
    this.maybeFail(artistId);
    return this.appearsOnById.get(artistId) ?? [];
  }

  async albumDates(ids: string[]): Promise<Map<string, AlbumDate>> {
    this.calls.push(`albumDates:${ids.join(",")}`);
    this.maybeFail();
    return new Map(ids.filter((id) => this.datesById.has(id)).map((id) => [id, this.datesById.get(id)!]));
  }

  async preRelease(artistId: string): Promise<ReleaseSummary | null> {
    this.calls.push(`preRelease:${artistId}`);
    this.maybeFail(artistId);
    return this.preReleaseById.get(artistId) ?? null;
  }
}
