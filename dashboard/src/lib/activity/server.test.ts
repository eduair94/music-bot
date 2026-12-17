import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as staticInfo from "next/dist/build/analysis/get-page-static-info";
import { frameRules } from "../../../next.config.mjs";
import { beginLoading, createRoom, joinRoom, type RoomState, startMatch, step } from "./engine";
import { ACTIVITY_PATH, isActivityLaunch } from "./launch";
import { localeFromAcceptLanguage } from "./locale";
import { resultOf, scoreOps, scoreUpdates } from "./resultsLogic";
import { isAllowedMediaUrl, mediaPath, readMediaLink, readSession, SESSION_TTL_MS, signSession } from "./tokens";

const SECRET = "test-secret";
const NOW = 1_700_000_000_000;
const USER = { id: "123456789012345678", name: "Alice", avatar: "abc" };

describe("session tokens", () => {
  it("round-trips and expires", () => {
    const token = signSession(USER, SECRET, NOW);
    expect(readSession(token, SECRET, NOW + 1000)).toEqual(USER);
    expect(readSession(token, SECRET, NOW + SESSION_TTL_MS + 1)).toBeNull();
  });

  it("refuses forged, re-signed and malformed tokens", () => {
    const token = signSession(USER, SECRET, NOW);
    const [body, sig] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ u: "999999999999999999", n: "Eve", a: null, e: NOW + 1e9 })).toString("base64url");
    expect(readSession(`${forged}.${sig}`, SECRET, NOW)).toBeNull();
    expect(readSession(token, "other-secret", NOW)).toBeNull();
    expect(readSession(`${body}.${sig}.x`, SECRET, NOW)).toBeNull();
    expect(readSession("", SECRET, NOW)).toBeNull();
    expect(readSession(signSession({ ...USER, id: "admin" }, SECRET, NOW), SECRET, NOW)).toBeNull();
  });
});

describe("media links", () => {
  it("relays only signed links to song-cover CDNs", () => {
    const url = "https://i.scdn.co/image/ab67616d0000b273abc";
    const path = mediaPath(url, SECRET)!;
    const params = new URL(path, "https://x").searchParams;
    expect(readMediaLink(params.get("u"), params.get("s"), SECRET)).toBe(url);
    expect(readMediaLink(params.get("u"), "A".repeat(22), SECRET)).toBeNull();
    expect(mediaPath("https://evil.example/x.png", SECRET)).toBeNull();
    expect(isAllowedMediaUrl("http://i.scdn.co/x")).toBe(false);
    expect(isAllowedMediaUrl("https://i.scdn.co:8443/x")).toBe(false);
    expect(isAllowedMediaUrl("https://is3-ssl.mzstatic.com/a.jpg")).toBe(true);
    expect(isAllowedMediaUrl("https://e-cdns-images.dzcdn.net/a.jpg")).toBe(true);
  });
});

describe("launch and locale", () => {
  it("treats only the root with Discord's launch parameters as the Activity", () => {
    expect(isActivityLaunch("/", new URLSearchParams("frame_id=a&instance_id=b&platform=desktop"))).toBe(true);
    expect(isActivityLaunch("/", new URLSearchParams("frame_id=a"))).toBe(false);
    expect(isActivityLaunch("/es", new URLSearchParams("frame_id=a&instance_id=b"))).toBe(false);
    expect(ACTIVITY_PATH).toBe("/activity");
  });

  it("follows the first supported language", () => {
    expect(localeFromAcceptLanguage("pt-BR,pt;q=0.9,en;q=0.8")).toBe("pt-BR");
    expect(localeFromAcceptLanguage("xx-YY,es;q=0.5")).toBe("es");
    expect(localeFromAcceptLanguage(null)).toBe("en");
  });
});

describe("middleware and framing", () => {
  // Next reads the matcher statically from the source, so the test does too
  // (importing the middleware would pull in next-auth and the i18n runtime).
  const source = readFileSync(new URL("../../middleware.ts", import.meta.url), "utf8");
  const literal = /matcher:\s*\[[\s\S]*?("\/.*")\s*,?\s*\]/.exec(source)?.[1];
  // Exported at runtime, missing from the .d.ts: the function Next itself uses to compile `config.matcher`.
  const { getMiddlewareMatchers } = staticInfo as unknown as {
    getMiddlewareMatchers: (matcher: unknown, config: unknown) => Array<{ regexp: string }>;
  };
  const matchers = getMiddlewareMatchers([JSON.parse(literal ?? '""')], { i18n: undefined } as never);
  const runs = (path: string) => matchers.some((m) => new RegExp(m.regexp).test(path));

  it("keeps i18n off the Activity and its API but on for the root", () => {
    expect(runs("/")).toBe(true);
    expect(runs("/commands")).toBe(true);
    expect(runs("/activity")).toBe(false);
    expect(runs("/activity/")).toBe(false);
    expect(runs("/api/activity/rooms/abc")).toBe(false);
    expect(runs("/activityfeed")).toBe(true);
  });

  it("allows framing only for the Activity", async () => {
    const { tryToParsePath } = await import("next/dist/lib/try-to-parse-path");
    const deny = (path: string, query: Record<string, string> = {}) =>
      frameRules.some((rule: { source: string; missing?: Array<{ key: string }> }) => {
        const parsed = tryToParsePath(rule.source);
        if (!parsed.regexStr || !new RegExp(parsed.regexStr).test(path)) return false;
        return !(rule.missing ?? []).some((m) => m.key in query);
      });
    expect(deny("/commands")).toBe(true);
    expect(deny("/")).toBe(true);
    expect(deny("/", { frame_id: "x" })).toBe(false);
    expect(deny("/activity")).toBe(false);
    expect(deny("/activityfeed")).toBe(true);
    expect(deny("/api/activity/session")).toBe(true);
  });
});

function finished(players: number): RoomState {
  let room = createRoom({ instanceId: "i-123456", guildId: "200000000000000000", channelId: "300000000000000000", now: 0 });
  for (let i = 1; i <= players; i++) {
    const r = joinRoom(room, { id: `dev-${i}`, name: `P${i}`, avatar: null }, i);
    if (r.ok) room = r.state;
  }
  const active = new Set(Object.keys(room.players));
  const loading = beginLoading(room, "dev-1", active, 10);
  if (!loading.ok) throw new Error(loading.error);
  room = startMatch(loading.state, { id: "m1", questions: [{ kind: "quiz", ask: "song", choices: ["a", "b", "c", "d"] }] }, 20);
  room = step(room, room.match!.opensAt)!;
  room = step(room, room.match!.closesAt, {
    secret: { correct: [1], reveals: [{ kind: "quiz", correct: 1, song: { title: "t", artist: "a", cover: null } }] },
    answers: players > 1 ? { "dev-2": { choice: 1, at: room.match!.opensAt }, "dev-1": { choice: 0, at: room.match!.opensAt } } : {},
  })!;
  return step(room, room.match!.stageEndsAt)!;
}

describe("results", () => {
  it("records the ranking with the match setup", () => {
    const result = resultOf(finished(3), new Date(NOW))!;
    expect(result).toMatchObject({ matchId: "m1", game: "quiz", rounds: 1, setup: { genre: "top", ask: "song" }, post: { state: "pending" } });
    expect(result.players[0]).toMatchObject({ userId: "dev-2", correct: 1 });
  });

  it("scores only players who scored, with a win for the top of a real match", () => {
    const updates = scoreUpdates(resultOf(finished(3), new Date(NOW))!);
    expect(updates).toEqual([expect.objectContaining({ userId: "dev-2", wins: 1 })]);
    expect(scoreUpdates(resultOf(finished(1), new Date(NOW))!)).toEqual([]);
  });

  it("adds each update to the month and all-time rows", () => {
    const ops = scoreOps("g", [{ userId: "u", points: 10, correct: 1, wins: 0 }], new Date(Date.UTC(2026, 11, 17)));
    expect(ops.map((o) => o.updateOne.filter.period)).toEqual(["2026-12", "all"]);
    expect(ops[0].updateOne.update.$inc).toEqual({ points: 10, correct: 1, games: 1, wins: 0 });
  });

  it("has no result before the final", () => {
    const room = createRoom({ instanceId: "i-123456", guildId: null, channelId: "3", now: 0 });
    expect(resultOf(room, new Date())).toBeNull();
  });
});
