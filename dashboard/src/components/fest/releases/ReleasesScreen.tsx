"use client";

import { RotateCw } from "lucide-react";
import { useTranslations } from "next-intl";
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
  const t = useTranslations("releases");
  const api = useReleases(demo);
  const toast = useToast();
  const { follows, limit, loading, error, prefs } = api;
  const followedIds = useMemo(() => new Set(follows.map((f) => f.artistId)), [follows]);

  const follow = useCallback(
    async (artist: ArtistSummary) => {
      const result = await api.follow(artist);
      if (result === "added") {
        toast.push({
          title: t("screen.toastFollowing", { name: artist.name }),
          detail: prefs?.dm === false ? t("screen.dmOffDetail") : t("screen.nextReleaseDetail"),
        });
      } else if (result === "limit") {
        toast.push({ tone: "error", title: t("screen.limitTitle", { limit }), detail: t("screen.limitDetail") });
      } else if (result === "not_found") {
        toast.push({ tone: "error", title: t("screen.notFound") });
      } else if (result === "error") {
        toast.push({ tone: "error", title: t("screen.followFailed", { name: artist.name }), detail: t("tryAgainMoment") });
      }
    },
    [api, limit, prefs?.dm, t, toast],
  );

  const unfollow = useCallback(
    async (artistId: string) => {
      const name = follows.find((f) => f.artistId === artistId)?.artistName ?? t("screen.thatArtist");
      if (await api.unfollow(artistId)) toast.push({ title: t("screen.unfollowed", { name }) });
      else toast.push({ tone: "error", title: t("screen.unfollowFailed", { name }), detail: t("tryAgainMoment") });
    },
    [api, follows, t, toast],
  );

  const dm = prefs?.dm !== false;
  const browsers = Boolean(prefs?.browsers);
  const channels = dm && browsers ? "both" : dm ? "dm" : browsers ? "browser" : "none";
  const status = loading
    ? t("loading")
    : error
      ? error
      : t("screen.status", { count: follows.length, limit, channels });

  return (
    <>
      <PageHead title={t("title")} status={status} />
      <div className="px-4 pb-24 pt-6 sm:px-6">
        <div className="grid max-w-6xl gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
          <div className="min-w-0">
            <section aria-labelledby="follow-heading">
              <h2 id="follow-heading" className="bill text-[28px]">
                {t("screen.followHeading")}
              </h2>
              <p className="mb-3 mt-1 max-w-[60ch] text-[14px] text-ink-2">
                {t.rich("screen.followIntro", { cmd: (chunks) => <Cmd>{chunks}</Cmd> })}
              </p>
              <ArtistSearch search={api.search} onPick={follow} followedIds={followedIds} disabled={loading || follows.length >= limit} />
            </section>

            <section aria-labelledby="following-heading" className="mt-10">
              <h2 id="following-heading" className="bill border-b-2 border-ink pb-2 text-[28px]">
                {t("screen.followingHeading")}
              </h2>
              {loading ? (
                <div aria-busy="true" aria-label={t("screen.loadingFollows")}>
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="flex items-center gap-3 border-t border-rule py-4">
                      <div className="h-[52px] w-[52px] animate-pulse rounded-full bg-ink/10" style={{ animationDelay: `${i * 120}ms` }} />
                      <div className="h-6 w-48 animate-pulse rounded-[3px] bg-ink/10" style={{ animationDelay: `${i * 120}ms` }} />
                    </div>
                  ))}
                </div>
              ) : error ? (
                <div className="py-5">
                  <p className="text-[15px] text-ink-2">{t("screen.errorSafe", { error })}</p>
                  <Button variant="ink" className="mt-4" onClick={() => void api.refresh()}>
                    <RotateCw size={16} /> {t("screen.tryAgain")}
                  </Button>
                </div>
              ) : follows.length === 0 ? (
                <p className="py-5 text-[15px] leading-relaxed text-ink-2">
                  {t.rich("screen.empty", { strong: (chunks) => <strong>{chunks}</strong> })}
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
