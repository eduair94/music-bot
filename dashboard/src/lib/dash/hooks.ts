"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { describeApiError, guildApi } from "./api";
import type { SetupState } from "../quick-setup";
import { demoActivity, demoAudit, demoHistory, demoMeta, demoPermissions, demoSettings, demoSetupState, isDemo } from "./demo";
import { useGuildLive } from "./live";
import type { Activity, AuditItem, GuildMeta, HistoryItem, PermissionConfig } from "./types";

interface Resource<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  /** Refetch; resolves to the fresh data, or null when it could not load (the previous data stays). */
  reload: () => Promise<T | null>;
  setData: (d: T) => void;
}

/** Fetch /api/guilds/:id/<path> (or the demo fixture) and refetch when `version` changes. */
function useGuildResource<T>(path: string, demo: () => T, version = 0): Resource<T> {
  const { guildId } = useGuildLive();
  const offline = isDemo(guildId);
  const [data, setData] = useState<T | null>(() => (offline ? demo() : null));
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!offline);
  const t = useTranslations("dash.live");
  // Read through a ref so a language change doesn't refetch.
  const tRef = useRef(t);
  tRef.current = t;

  const reload = useCallback(async (): Promise<T | null> => {
    if (offline) {
      const fixture = demo();
      setData(fixture);
      return fixture;
    }
    setLoading(true);
    try {
      const fresh = await guildApi<T>(guildId, path);
      setData(fresh);
      setError(null);
      return fresh;
    } catch (e) {
      const err = describeApiError(e, (status) => tRef.current("requestFailed", { status }));
      setError(err instanceof Error ? err.message : tRef.current("loadFailed"));
      return null;
    } finally {
      setLoading(false);
    }
  }, [guildId, offline, path]);

  useEffect(() => {
    void reload();
  }, [reload, version]);

  return { data, error, loading, reload, setData };
}

export function useGuildMeta() {
  return useGuildResource<GuildMeta>("meta", demoMeta);
}

export function usePermissions() {
  const { settingsVersion } = useGuildLive();
  return useGuildResource<PermissionConfig>("permissions", demoPermissions, settingsVersion);
}

export function useSettings() {
  const { settingsVersion } = useGuildLive();
  return useGuildResource<Record<string, unknown>>("settings", demoSettings, settingsVersion);
}

/** GET /setup: what the quick-setup wizard needs (roles with counts, postable channels, the last setup). */
export function useSetupState() {
  const { settingsVersion } = useGuildLive();
  return useGuildResource<SetupState>("setup", demoSetupState, settingsVersion);
}

export function useActivity(days: 7 | 30) {
  return useGuildResource<Activity>(`activity?days=${days}`, () => demoActivity(days));
}

export function useHistory() {
  const r = useGuildResource<{ items: HistoryItem[] }>("history?limit=50", () => ({ items: demoHistory() }));
  return r;
}

export function useAudit() {
  return useGuildResource<{ items: AuditItem[] }>("audit?limit=50", () => ({ items: demoAudit() }));
}

/** Save to /api/guilds/:id/<path>; in demo mode resolves locally. */
export function useGuildSave() {
  const { guildId } = useGuildLive();
  const offline = isDemo(guildId);
  return useCallback(
    async <T,>(path: string, method: "PUT" | "PATCH", body: unknown): Promise<T> => {
      if (offline) {
        await new Promise((r) => setTimeout(r, 350));
        return body as T;
      }
      return guildApi<T>(guildId, path, { method, body: JSON.stringify(body) });
    },
    [guildId, offline],
  );
}
