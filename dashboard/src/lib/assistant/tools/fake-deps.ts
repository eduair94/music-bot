/**
 * Test helper for the assistant tools: a signed-in context that records the
 * events it emits, and `vi.fn()`-backed fakes for every `ToolDeps` member with
 * harmless defaults, overridable per test.
 *
 * Not a test file (vitest does not collect it), but only tests import it.
 */

import { vi } from "vitest";
import { createDefaultConfig } from "../../../../../shared/permissions";
import type { GuildAccess } from "../../guild-access";
import type { PublicStats } from "../../public-stats-shape";
import type { AssistantEvent } from "../sse";
import type { ToolContext, ToolDeps } from "./types";

export const TEST_USER_ID = "111111111111111111";
export const TEST_GUILD_ID = "222222222222222222";

/** A member of `TEST_GUILD_ID` who manages it, with default permission rules and nobody in voice. */
export function fakeAccess(overrides: Partial<GuildAccess> = {}): GuildAccess {
  const guildId = overrides.guildId ?? TEST_GUILD_ID;
  return {
    guildId,
    guild: { id: guildId, name: "Test Lounge", icon: null },
    userId: TEST_USER_ID,
    username: "Tester",
    avatar: null,
    isAdmin: true,
    roleIds: [],
    voiceChannelId: null,
    config: createDefaultConfig(),
    settings: null,
    ...overrides,
  };
}

/** Four players, three online, two voice channels live; the primary has been up for a while. */
export function fakeStats(overrides: Partial<PublicStats> = {}): PublicStats {
  const now = Date.now();
  const player = (instance: number, online: boolean, playing: number, listeners: number) => ({
    instance,
    name: `Bypass ${instance}`,
    state: online ? ("online" as const) : ("offline" as const),
    pingMs: online ? 40 : null,
    servers: 10,
    startedAt: online ? new Date(now - (3 * 86400 + 4 * 3600) * 1000).toISOString() : null,
    lastSeenSec: online ? 5 : null,
    playing,
    listeners,
  });
  return {
    servers: 23,
    members: 4100,
    playingNow: 2,
    listenersNow: 6,
    peakVoiceChannels: 3,
    peakVoiceChannelsAt: new Date(now - 6 * 3600 * 1000).toISOString(),
    peakListeners: 9,
    listeningHours: 1_240,
    songsPlayed: 98_000,
    players: [player(1, true, 1, 4), player(2, true, 1, 2), player(3, true, 0, 0), player(4, false, 0, 0)],
    online: 3,
    generatedAt: new Date(now).toISOString(),
    ...overrides,
  };
}

export interface FakeCtx extends ToolContext {
  /** Everything passed to `emit`, in order. */
  events: AssistantEvent[];
}

/** Signed in as `TEST_USER_ID` by default; `fakeCtx({ user: null })` is an anonymous visitor. */
export function fakeCtx(overrides: Partial<ToolContext> = {}): FakeCtx {
  const events: AssistantEvent[] = [];
  return {
    user: { id: TEST_USER_ID, name: "Tester" },
    currentGuildId: null,
    signal: new AbortController().signal,
    ...overrides,
    emit(event) {
      events.push(event);
      overrides.emit?.(event);
    },
    events,
  };
}

export type FakeDepsOverrides = Partial<Omit<ToolDeps, "collections">> & {
  collections?: Partial<ToolDeps["collections"]>;
};

/** Every member is a `vi.fn()`; inspect one with `vi.mocked(deps.runCommand)`. */
export function fakeDeps(overrides: FakeDepsOverrides = {}): ToolDeps {
  let confirmCount = 0;
  const { collections, ...rest } = overrides;
  return {
    resolveAccess: vi.fn(async (guildId: string) => fakeAccess({ guildId })),
    listServers: vi.fn(async () => []),
    readPlayback: vi.fn(async () => null),
    aloneWithAnyInstance: vi.fn(async () => false),
    runCommand: vi.fn(async () => ({ ok: true, status: 200, message: "Done" })),
    previewCommand: vi.fn(async () => ({ ok: true as const, params: {}, group: null })),
    settingsDocument: vi.fn(() => ({})),
    applySettings: vi.fn(async () => ({ ok: true as const, settings: {}, changed: [] })),
    guildRoles: vi.fn(async () => []),
    savePermissionConfig: vi.fn(async () => undefined),
    publicStats: vi.fn(async () => fakeStats()),
    signConfirm: vi.fn(() => {
      confirmCount += 1;
      return { token: `token-${confirmCount}`, jti: `jti-${confirmCount}`, expiresAt: Date.now() + 5 * 60 * 1000 };
    }),
    ...rest,
    collections: {
      list: vi.fn(async () => []),
      get: vi.fn(async () => null),
      create: vi.fn(async (_userId: string, name: string) => ({ ok: true as const, value: { id: "col-1", name, trackCount: 0 } })),
      rename: vi.fn(async (_userId: string, id: string, name: string) => ({ ok: true as const, value: { id, name, trackCount: 0 } })),
      remove: vi.fn(async () => ({ ok: true as const, value: true as const })),
      addTracks: vi.fn(async (_userId: string, _id: string, tracks: unknown[]) => ({
        ok: true as const,
        value: { tracksAdded: tracks.length, totalTracks: tracks.length },
      })),
      removeTracks: vi.fn(async (_userId: string, _id: string, indexes: number[]) => ({
        ok: true as const,
        value: { removedCount: indexes.length, totalTracks: 0 },
      })),
      ...collections,
    },
  };
}
