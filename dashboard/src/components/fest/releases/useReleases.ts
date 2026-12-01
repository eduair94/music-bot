"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import type { FollowView, PrefsView } from "@/lib/releases";
import type { ArtistSummary, ReleaseFilters, ReleaseSummary } from "../../../../../shared/releases";
import { demoInbox, demoFollows, demoSearch } from "./demoReleases";

export type { FollowView, PrefsView };

export interface PrefsState extends PrefsView {
  browsers: number;
  pushConfigured: boolean;
}

export interface InboxItem {
  release: ReleaseSummary & { kind: "release" | "feature" | "prerelease"; artistIds: string[]; variants: number };
  createdAt: string;
}

export type FollowResult = "added" | "exists" | "limit" | "not_found" | "error";

export interface ReleasesApi {
  demo: boolean;
  loading: boolean;
  error: string | null;
  follows: FollowView[];
  limit: number;
  prefs: PrefsState | null;
  inbox: InboxItem[];
  refresh(): Promise<void>;
  search(q: string): Promise<ArtistSummary[]>;
  follow(artist: ArtistSummary): Promise<FollowResult>;
  unfollow(artistId: string): Promise<boolean>;
  patch(artistId: string, patch: { filters?: ReleaseFilters; muted?: boolean }): Promise<boolean>;
  setPrefs(patch: Partial<Pick<PrefsView, "dm" | "push" | "digestThreshold">>): Promise<boolean>;
  testPush(): Promise<{ ok: boolean; result?: string; error?: string }>;
}

async function json<T>(input: string, init?: RequestInit): Promise<{ ok: boolean; status: number; body: T | null }> {
  try {
    const res = await fetch(input, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
    let body: T | null = null;
    try {
      body = (await res.json()) as T;
    } catch {
      body = null;
    }
    return { ok: res.ok, status: res.status, body };
  } catch {
    return { ok: false, status: 0, body: null };
  }
}

export function useReleases(demo: boolean): ReleasesApi {
  const live = useLiveReleases(!demo);
  const fake = useDemoReleases(demo);
  return demo ? fake : live;
}

function useLiveReleases(enabled: boolean): ReleasesApi {
  const t = useTranslations("releases.screen");
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const [follows, setFollows] = useState<FollowView[]>([]);
  const [limit, setLimit] = useState(100);
  const [prefs, setPrefsState] = useState<PrefsState | null>(null);
  const [inbox, setInbox] = useState<InboxItem[]>([]);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    const [f, p, i] = await Promise.all([
      json<{ follows: FollowView[]; limit: number }>("/api/releases/follows"),
      json<PrefsState>("/api/releases/prefs"),
      json<{ items: InboxItem[] }>("/api/releases/inbox?limit=50")
    ]);
    if (!f.ok || !f.body) setError(t("loadError"));
    else {
      setError(null);
      setFollows(f.body.follows);
      setLimit(f.body.limit);
    }
    if (p.ok && p.body) setPrefsState(p.body);
    if (i.ok && i.body) setInbox(i.body.items);
    setLoading(false);
  }, [enabled, t]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return {
    demo: false,
    loading,
    error,
    follows,
    limit,
    prefs,
    inbox,
    refresh,
    async search(q) {
      const r = await json<{ artists: ArtistSummary[] }>(`/api/releases/search?q=${encodeURIComponent(q)}`);
      return r.body?.artists ?? [];
    },
    async follow(artist) {
      const r = await json<{ follow?: FollowView; status?: string; error?: string }>("/api/releases/follows", {
        method: "POST",
        body: JSON.stringify({ artist: artist.id })
      });
      if (r.status === 409) return "limit";
      if (r.status === 404) return "not_found";
      if (!r.ok || !r.body?.follow) return "error";
      const follow = r.body.follow;
      setFollows((list) => [follow, ...list.filter((x) => x.artistId !== follow.artistId)]);
      return r.body.status === "exists" ? "exists" : "added";
    },
    async unfollow(artistId) {
      const r = await json(`/api/releases/follows?artistId=${artistId}`, { method: "DELETE" });
      if (r.ok) setFollows((list) => list.filter((f) => f.artistId !== artistId));
      return r.ok;
    },
    async patch(artistId, patch) {
      const before = follows;
      setFollows((list) => list.map((f) => (f.artistId === artistId ? { ...f, ...patch } : f)));
      const r = await json("/api/releases/follows", { method: "PATCH", body: JSON.stringify({ artistId, ...patch }) });
      if (!r.ok) setFollows(before);
      return r.ok;
    },
    async setPrefs(patch) {
      const r = await json<PrefsView>("/api/releases/prefs", { method: "PATCH", body: JSON.stringify(patch) });
      if (r.ok && r.body) setPrefsState((p) => (p ? { ...p, ...r.body! } : p));
      return r.ok;
    },
    async testPush() {
      const r = await json<{ ok: boolean; result?: string; error?: string }>("/api/push/test", { method: "POST" });
      return r.body ?? { ok: false, error: "network" };
    }
  };
}

/** In-memory version for demo mode (no session, no requests). */
function useDemoReleases(enabled: boolean): ReleasesApi {
  const [follows, setFollows] = useState<FollowView[]>(() => (enabled ? demoFollows() : []));
  const [prefs, setPrefsState] = useState<PrefsState | null>(() =>
    enabled ? { dm: true, push: false, dmBlockedAt: null, digestThreshold: 4, browsers: 0, pushConfigured: true } : null
  );
  return {
    demo: true,
    loading: false,
    error: null,
    follows,
    limit: 100,
    prefs,
    inbox: enabled ? demoInbox() : [],
    async refresh() {},
    async search(q) {
      return demoSearch(q);
    },
    async follow(artist) {
      if (follows.some((f) => f.artistId === artist.id)) return "exists";
      setFollows((list) => [
        {
          artistId: artist.id,
          artistName: artist.name,
          artistImage: artist.image,
          filters: { albums: true, singles: true, compilations: false, features: false },
          muted: false,
          createdAt: new Date().toISOString(),
          latest: null
        },
        ...list
      ]);
      return "added";
    },
    async unfollow(artistId) {
      setFollows((list) => list.filter((f) => f.artistId !== artistId));
      return true;
    },
    async patch(artistId, patch) {
      setFollows((list) => list.map((f) => (f.artistId === artistId ? { ...f, ...patch } : f)));
      return true;
    },
    async setPrefs(patch) {
      setPrefsState((p) => (p ? { ...p, ...patch } : p));
      return true;
    },
    async testPush() {
      return { ok: true, result: "sent:1" };
    }
  };
}
