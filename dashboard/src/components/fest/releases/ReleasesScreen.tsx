"use client";

import { RotateCw } from "lucide-react";
import { useCallback, useMemo } from "react";
import type { ArtistSummary } from "../../../../../shared/releases";
import { PageHead } from "../account/PageHead";
import { useToast } from "../Toast";
import { Button } from "../ui";
import { AlertSettings } from "./AlertSettings";
import { ArtistSearch } from "./ArtistSearch";
import { FollowingGrid } from "./FollowingGrid";
import { Inbox } from "./Inbox";
import { Cmd } from "./parts";
import { useReleases } from "./useReleases";

/** /releases: follow artists, choose how alerts arrive, see what came out. */
export function ReleasesScreen({ demo }: { demo: boolean }) {
  const api = useReleases(demo);
  const toast = useToast();
  const { follows, limit, loading, error, prefs } = api;
  const followedIds = useMemo(() => new Set(follows.map((f) => f.artistId)), [follows]);

  const follow = useCallback(
    async (artist: ArtistSummary) => {
      const result = await api.follow(artist);
      if (result === "added") {
        toast.push({
          title: `Following ${artist.name}`,
          detail: prefs?.dm === false ? "DM alerts are off; turn them on below or use browser alerts." : "You'll hear about their next release.",
        });
      } else if (result === "limit") {
        toast.push({ tone: "error", title: `You can follow up to ${limit} artists`, detail: "Unfollow someone first." });
      } else if (result === "not_found") {
        toast.push({ tone: "error", title: "Artist not found on Spotify" });
      } else if (result === "error") {
        toast.push({ tone: "error", title: `Couldn't follow ${artist.name}`, detail: "Try again in a moment." });
      }
    },
    [api, limit, prefs?.dm, toast],
  );

  const unfollow = useCallback(
    async (artistId: string) => {
      const name = follows.find((f) => f.artistId === artistId)?.artistName ?? "that artist";
      if (await api.unfollow(artistId)) toast.push({ title: `Unfollowed ${name}` });
      else toast.push({ tone: "error", title: `Couldn't unfollow ${name}`, detail: "Try again in a moment." });
    },
    [api, follows, toast],
  );

  const status = loading
    ? "Loading…"
    : error
      ? error
      : `${follows.length} of ${limit} artists · alerts by ${[prefs?.dm !== false ? "DM" : null, prefs?.browsers ? "browser" : null].filter(Boolean).join(" and ") || "inbox only"}`;

  return (
    <>
      <PageHead title="Releases" status={status} />
      <div className="px-4 pb-24 pt-6 sm:px-6">
        <div className="grid max-w-6xl gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
          <div className="min-w-0">
            <section aria-labelledby="follow-heading">
              <h2 id="follow-heading" className="bill text-[28px]">
                Follow an artist
              </h2>
              <p className="mb-3 mt-1 max-w-[60ch] text-[14px] text-ink-2">
                Bypass checks Spotify for new albums, singles and EPs and tells you when they land. Also in Discord with{" "}
                <Cmd>/releases follow</Cmd>.
              </p>
              <ArtistSearch search={api.search} onPick={follow} followedIds={followedIds} disabled={loading || follows.length >= limit} />
            </section>

            <section aria-labelledby="following-heading" className="mt-10">
              <h2 id="following-heading" className="bill border-b-2 border-ink pb-2 text-[28px]">
                Following
              </h2>
              {loading ? (
                <div aria-busy="true" aria-label="Loading the artists you follow">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="flex items-center gap-3 border-t border-rule py-4">
                      <div className="h-[52px] w-[52px] animate-pulse rounded-full bg-ink/10" style={{ animationDelay: `${i * 120}ms` }} />
                      <div className="h-6 w-48 animate-pulse rounded-[3px] bg-ink/10" style={{ animationDelay: `${i * 120}ms` }} />
                    </div>
                  ))}
                </div>
              ) : error ? (
                <div className="py-5">
                  <p className="text-[15px] text-ink-2">{error}. Your follows are safe; this page just couldn&apos;t reach them.</p>
                  <Button variant="ink" className="mt-4" onClick={() => void api.refresh()}>
                    <RotateCw size={16} /> Try again
                  </Button>
                </div>
              ) : follows.length === 0 ? (
                <p className="py-5 text-[15px] leading-relaxed text-ink-2">
                  You don&apos;t follow anyone yet. Search above, or press <strong>🔔 Follow artist</strong> on the player in Discord while a song
                  plays.
                </p>
              ) : (
                <FollowingGrid follows={follows} onPatch={api.patch} onUnfollow={unfollow} />
              )}
            </section>
          </div>

          <aside className="min-w-0 space-y-10">
            <AlertSettings api={api} />
            <Inbox items={api.inbox} />
          </aside>
        </div>
      </div>
    </>
  );
}
