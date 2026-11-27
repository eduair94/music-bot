"use client";

import { AlertTriangle, CheckCircle2, Send } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FeedView, FollowView } from "@/lib/releases";
import { guildApi } from "@/lib/dash/api";
import { pingWarning } from "@/lib/releases-input";
import { isDemo } from "@/lib/dash/demo";
import { useGuildMeta } from "@/lib/dash/hooks";
import { useGuildLive } from "@/lib/dash/live";
import type { ArtistSummary } from "../../../../../shared/releases";
import { PageHead } from "../account/PageHead";
import { useToast } from "../Toast";
import { Button, Select, Switch } from "../ui";
import { ArtistSearch } from "./ArtistSearch";
import { demoFollows, demoSearch } from "./demoReleases";
import { FollowingGrid } from "./FollowingGrid";
import { Cmd } from "./parts";

interface FeedData {
  feed: FeedView | null;
  follows: FollowView[];
  canEdit: boolean;
  limit: number;
}

/** What each feed problem means, in words a server admin can act on. */
const PROBLEMS: Record<string, string> = {
  missing_access: "Bypass can't see the feed channel. Give it the View Channel permission there.",
  missing_send: "Bypass can't send messages in the feed channel. Give it the Send Messages permission there.",
  missing_embed: "Bypass can't embed links in the feed channel. Give it the Embed Links permission there.",
  channel_gone: "The feed channel was deleted. Pick a new one below.",
  bot_not_in_guild: "Bypass isn't in this server anymore.",
  no_channel: "Pick a channel first.",
  not_running: "Release alerts aren't running right now. Try again in a minute.",
  timeout: "The bot didn't answer. Try again in a minute.",
  failed: "Discord didn't accept the post. Try again in a moment.",
};

function demoFeed(): FeedData {
  return {
    feed: { channelId: "t2", roleId: null, enabled: true, lastError: null, lastPostAt: new Date(Date.now() - 3 * 86400_000).toISOString() },
    follows: demoFollows().map((f) => ({ ...f, muted: false })),
    canEdit: true,
    limit: 50,
  };
}

/** A server's release feed: where new music is posted, who gets pinged, which artists. */
export function FeedScreen() {
  const { guildId } = useGuildLive();
  const offline = isDemo(guildId);
  const meta = useGuildMeta();
  const toast = useToast();
  const [data, setData] = useState<FeedData | null>(() => (offline ? demoFeed() : null));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    if (offline) return;
    try {
      setData(await guildApi<FeedData>(guildId, "releases"));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the release feed");
    }
  }, [guildId, offline]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = useCallback(
    async (patch: Record<string, unknown>, done?: string) => {
      if (offline) {
        setData((d) => {
          if (!d) return d;
          const feed = { ...(d.feed ?? { channelId: null, roleId: null, enabled: false, lastError: null, lastPostAt: null }), ...patch } as FeedView;
          return { ...d, feed };
        });
        if (done) toast.push({ title: done });
        return true;
      }
      setSaving(true);
      try {
        setData(await guildApi<FeedData>(guildId, "releases", { method: "PUT", body: JSON.stringify(patch) }));
        if (done) toast.push({ title: done });
        return true;
      } catch (e) {
        const message = e instanceof Error ? e.message : "Try again in a moment.";
        toast.push({ tone: "error", title: "Couldn't save", detail: message === "limit" ? `A server feed can follow up to ${data?.limit ?? 50} artists.` : message });
        return false;
      } finally {
        setSaving(false);
      }
    },
    [data?.limit, guildId, offline, toast],
  );

  const search = useCallback(
    async (q: string): Promise<ArtistSummary[]> => {
      if (offline) return demoSearch(q);
      const res = await fetch(`/api/releases/search?q=${encodeURIComponent(q)}`, { cache: "no-store" }).catch(() => null);
      return ((await res?.json().catch(() => null)) as { artists?: ArtistSummary[] } | null)?.artists ?? [];
    },
    [offline],
  );

  const add = useCallback(
    async (artist: ArtistSummary) => {
      if (offline) {
        setData((d) =>
          d
            ? {
                ...d,
                follows: [
                  { artistId: artist.id, artistName: artist.name, artistImage: artist.image, filters: { albums: true, singles: true, compilations: false, features: false }, muted: false, createdAt: new Date().toISOString(), latest: null },
                  ...d.follows,
                ],
              }
            : d,
        );
        return;
      }
      await save({ follow: artist.id }, `${artist.name} added to the feed`);
    },
    [offline, save],
  );

  const remove = useCallback(
    async (artistId: string) => {
      if (offline) {
        setData((d) => (d ? { ...d, follows: d.follows.filter((f) => f.artistId !== artistId) } : d));
        return;
      }
      await save({ unfollow: artistId }, "Removed from the feed");
    },
    [offline, save],
  );

  const sendTest = async () => {
    setTesting(true);
    setTestResult(null);
    let result: { ok: boolean; result?: string; error?: string } = { ok: true, result: "sent" };
    if (!offline) {
      try {
        result = await guildApi(guildId, "releases/test", { method: "POST" });
      } catch (e) {
        result = { ok: false, error: e instanceof Error ? e.message : "failed" };
      }
    }
    setTesting(false);
    const code = result.ok ? (result.result ?? "failed") : (result.error ?? "failed");
    setTestResult(code === "sent" ? { ok: true, text: "Test card posted. Check the channel." } : { ok: false, text: PROBLEMS[code] ?? PROBLEMS.failed });
    if (!offline) void load();
  };

  const feed = data?.feed ?? null;
  const canEdit = data?.canEdit ?? false;
  const followedIds = useMemo(() => new Set((data?.follows ?? []).map((f) => f.artistId)), [data?.follows]);
  const roles = (meta.data?.roles ?? []).filter((r) => r.id !== guildId && !r.managed);
  const channelName = meta.data?.textChannels.find((c) => c.id === feed?.channelId)?.name;
  const pingProblem = pingWarning(roles.find((r) => r.id === feed?.roleId));

  const status = !data
    ? error ?? "Loading…"
    : !feed?.channelId
      ? "Not set up yet"
      : feed.enabled
        ? `Posting in #${channelName ?? "…"} · ${data.follows.length} of ${data.limit} artists`
        : "Paused";

  return (
    <>
      <PageHead title="Releases" status={status} />
      <div className="px-4 pb-24 pt-6 sm:px-6">
        <div className="grid max-w-6xl gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]">
          <section aria-labelledby="feed-setup" className="min-w-0">
            <h2 id="feed-setup" className="bill border-b-2 border-ink pb-2 text-[28px]">
              Release feed
            </h2>
            <p className="mt-3 text-[14px] leading-relaxed text-ink-2">
              Bypass posts a card in this channel when an artist below releases new music. Members can follow those artists for
              themselves from the card, or with <Cmd>/releases follow</Cmd>.
            </p>
            {!canEdit && data ? (
              <p className="mt-3 rounded-[4px] border border-rule bg-paper px-3.5 py-2.5 text-[13px] text-ink-2">
                Only members allowed to change server settings can edit the feed.
              </p>
            ) : null}
            {feed?.lastError ? (
              <div role="status" className="mt-3 flex gap-2.5 rounded-[4px] border border-now bg-paper px-3.5 py-2.5 text-[14px] text-ink">
                <AlertTriangle size={17} aria-hidden className="mt-0.5 shrink-0 text-now" />
                <p>{PROBLEMS[feed.lastError.code] ?? PROBLEMS.failed}</p>
              </div>
            ) : null}

            <div className="mt-4 space-y-4">
              <label className="block">
                <span className="text-[15px] font-semibold text-ink">Channel</span>
                <Select
                  className="mt-1.5"
                  value={feed?.channelId ?? ""}
                  disabled={!canEdit || saving || !meta.data}
                  onChange={(e) => void save({ channelId: e.target.value || null }, e.target.value ? "Feed channel saved" : undefined)}
                >
                  <option value="">Choose a channel…</option>
                  {(meta.data?.textChannels ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      #{c.name}
                    </option>
                  ))}
                </Select>
              </label>
              <label className="block">
                <span className="text-[15px] font-semibold text-ink">Ping a role</span>
                <span className="block text-[13px] text-ink-3">Optional. The role must be mentionable.</span>
                <Select
                  className="mt-1.5"
                  value={feed?.roleId ?? ""}
                  disabled={!canEdit || saving || !meta.data || !feed?.channelId}
                  onChange={(e) => void save({ roleId: e.target.value || null }, "Ping saved")}
                >
                  <option value="">No ping</option>
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      @{r.name}
                    </option>
                  ))}
                </Select>
                {pingProblem ? (
                  <span role="status" className="mt-1.5 flex items-start gap-1.5 text-[13px] text-now">
                    <AlertTriangle size={14} aria-hidden className="mt-0.5 shrink-0" />
                    {pingProblem}
                  </span>
                ) : null}
              </label>
              <div className="flex items-center justify-between gap-4 border-t border-rule pt-4">
                <div>
                  <p className="text-[15px] font-semibold text-ink">Feed on</p>
                  <p className="text-[13px] text-ink-3">Pause it without losing the setup.</p>
                </div>
                <Switch
                  checked={Boolean(feed?.enabled)}
                  disabled={!canEdit || saving || !feed?.channelId}
                  label="Release feed on"
                  onChange={(v) => void save({ enabled: v }, v ? "Feed is on" : "Feed paused")}
                />
              </div>
              <div className="border-t border-rule pt-4">
                <Button size="sm" variant="outline" busy={testing} disabled={!canEdit || !feed?.channelId} onClick={() => void sendTest()}>
                  <Send size={14} /> Send test post
                </Button>
                {testResult ? (
                  <p className={`mt-2 flex items-start gap-1.5 text-[13px] ${testResult.ok ? "text-ink-2" : "text-now"}`} role="status">
                    {testResult.ok ? <CheckCircle2 size={14} aria-hidden className="mt-0.5 shrink-0" /> : <AlertTriangle size={14} aria-hidden className="mt-0.5 shrink-0" />}
                    {testResult.text}
                  </p>
                ) : null}
              </div>
            </div>
          </section>

          <section aria-labelledby="feed-artists" className="min-w-0">
            <h2 id="feed-artists" className="bill border-b-2 border-ink pb-2 text-[28px]">
              Artists {data ? <span className="clock text-[18px] text-ink-3">{data.follows.length}/{data.limit}</span> : null}
            </h2>
            {canEdit ? (
              <div className="mt-4">
                <ArtistSearch
                  search={search}
                  onPick={add}
                  followedIds={followedIds}
                  actionLabel="Add"
                  disabled={saving || (data ? data.follows.length >= data.limit : true)}
                  placeholder="Add an artist: search or paste a Spotify link"
                />
              </div>
            ) : null}
            {!data ? (
              <p className="py-5 text-[14px] text-ink-3">{error ?? "Loading…"}</p>
            ) : data.follows.length === 0 ? (
              <p className="py-5 text-[15px] text-ink-2">No artists yet. Add the ones this server cares about.</p>
            ) : (
              <div className="mt-4">
                <FollowingGrid follows={data.follows} onUnfollow={remove} readOnly={!canEdit} showMute={false} showFilters={false} />
              </div>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
