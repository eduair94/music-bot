import { PermissionFlagsBits, PermissionsBitField } from "discord.js";
import { describe, expect, it } from "vitest";
import { buildReleaseCard } from "../../services/releases/card";
import { feedPermissionProblem } from "../../services/releases/discordTransport";
import type { ReleaseRecord } from "../../services/releases/types";

const NOW = new Date("2026-11-27T12:00:00Z");
const A = { id: "4q3ewBCX7sLwd24euuV69X", name: "Bad Bunny" };

const record = (n: number, extra: Partial<ReleaseRecord> = {}): ReleaseRecord => ({
  id: String(n).padStart(22, "r"),
  name: `Release ${n}`,
  type: "SINGLE",
  date: "2026-11-27T00:00:00Z",
  precision: "DAY",
  cover: { small: "https://i.scdn.co/s", medium: "https://i.scdn.co/m", large: "https://i.scdn.co/l" },
  url: `https://open.spotify.com/album/${String(n).padStart(22, "r")}`,
  trackCount: 3,
  artists: [A],
  kind: "release",
  artistIds: [A.id],
  variants: 0,
  detectedAt: NOW,
  ...extra
});

/** Every component in a container's JSON, depth first. */
function flatten(json: any): any[] {
  const out: any[] = [];
  const walk = (node: any) => {
    if (!node || typeof node !== "object") return;
    out.push(node);
    for (const child of node.components ?? []) walk(child);
    if (node.accessory) walk(node.accessory);
  };
  walk(json);
  return out;
}

const text = (json: any) => flatten(json).filter((c) => c.type === 10).map((c) => c.content).join("\n");
const buttons = (json: any) => flatten(json).filter((c) => c.type === 2);

describe("buildReleaseCard", () => {
  it("single DM card has play, Spotify link and mute buttons", () => {
    const json = buildReleaseCard([record(1)], { surface: "dm", now: NOW }).toJSON();
    const ids = buttons(json).map((b) => b.custom_id ?? b.url);
    expect(ids).toEqual([`releases:play:${record(1).id}`, record(1).url, `releases:mute:${A.id}`]);
    expect(text(json)).toContain("Release 1");
    expect(text(json)).toContain("Bad Bunny");
    expect(flatten(json).some((c) => c.type === 11 && c.media?.url === "https://i.scdn.co/l")).toBe(true);
  });

  it("channel card has follow instead of mute", () => {
    const ids = buttons(buildReleaseCard([record(1)], { surface: "channel", now: NOW }).toJSON()).map((b) => b.custom_id ?? b.url);
    expect(ids).toContain(`releases:follow:${A.id}`);
    expect(ids.some((id: string) => id.startsWith("releases:mute"))).toBe(false);
  });

  it("has no follow or mute button when the card names no artist id (sample card)", () => {
    for (const surface of ["dm", "channel", "preview"] as const) {
      const ids = buttons(buildReleaseCard([record(6, { artistIds: [] })], { surface, now: NOW }).toJSON()).map((b) => b.custom_id ?? b.url);
      expect(ids.some((id: string) => /^releases:(follow|mute):/.test(id))).toBe(false);
    }
  });

  it("future release says when it comes out", () => {
    const json = buildReleaseCard([record(2, { date: "2026-12-05T00:00:00Z", kind: "prerelease", type: "ALBUM" })], { surface: "dm", now: NOW }).toJSON();
    expect(text(json)).toMatch(/Out <t:\d+:D>/);
  });

  it("mentions folded versions", () => {
    expect(text(buildReleaseCard([record(3, { variants: 1 })], { surface: "dm", now: NOW }).toJSON())).toContain("+1");
  });

  it("digest lists every release and links the inbox", () => {
    const json = buildReleaseCard([record(1), record(2), record(3), record(4)], { surface: "dm", now: NOW }).toJSON();
    const body = text(json);
    for (const n of [1, 2, 3, 4]) expect(body).toContain(`Release ${n}`);
    expect(body).toContain("4");
    expect(buttons(json).map((b) => b.url)).toContain("https://music-bot.checkleaked.com/releases");
  });

  it("channel digest links to the server's release feed, not the personal inbox", () => {
    const json = buildReleaseCard([record(1), record(2), record(3), record(4)], { surface: "channel", now: NOW, guildId: "123456789012345678" }).toJSON();
    const urls = buttons(json).map((b) => b.url);
    expect(urls).toContain("https://music-bot.checkleaked.com/servers/123456789012345678/releases");
    expect(urls).not.toContain("https://music-bot.checkleaked.com/releases");
  });

  it("escapes markdown in release names", () => {
    expect(text(buildReleaseCard([record(5, { name: "**bold** _x_" })], { surface: "dm", now: NOW }).toJSON())).toContain("\\*\\*bold\\*\\*");
  });
});

describe("feedPermissionProblem", () => {
  const me = {} as any;
  const channel = (bits: bigint[]) => ({ isTextBased: () => true, permissionsFor: () => new PermissionsBitField(bits) }) as any;

  it("maps missing permissions and missing channel", () => {
    expect(feedPermissionProblem(null, me)).toBe("channel_gone");
    expect(feedPermissionProblem(channel([]), null)).toBe("bot_not_in_guild");
    expect(feedPermissionProblem(channel([]), me)).toBe("missing_access");
    expect(feedPermissionProblem(channel([PermissionFlagsBits.ViewChannel]), me)).toBe("missing_send");
    expect(feedPermissionProblem(channel([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]), me)).toBe("missing_embed");
    expect(
      feedPermissionProblem(channel([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks]), me)
    ).toBeNull();
  });
});
