import { ContainerBuilder } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import en from "../../locales/en.json";
import { addClip, sendWithClipFallback } from "../../services/clipMedia";
import { CLIPS, type ClipId, clipForFeature, clipUrl } from "../../shared/clips";
import { SITE_URL } from "../../shared/links";

/** "a.b.c" lookup in a nested catalog. */
const getPath = (obj: any, path: string): unknown => path.split(".").reduce((o, k) => (o == null ? o : o[k]), obj);

const buildWith = vi.fn((withClip: boolean) => {
  const c = new ContainerBuilder().addTextDisplayComponents((t) => t.setContent("hi"));
  return withClip ? addClip(c, "first-song") : c;
});

describe("clip registry", () => {
  it("versions every clip URL on the site host", () => {
    for (const id of Object.keys(CLIPS) as ClipId[]) {
      expect(clipUrl(id)).toMatch(new RegExp(`^${SITE_URL}/media/clips/${id}\\.gif\\?v=\\d+$`));
    }
  });

  it("maps each tip feature to its clip", () => {
    expect(clipForFeature("lyrics")).toBe("lyrics");
    expect(clipForFeature("panel")).toBe("panel");
    expect(clipForFeature("guess")).toBe("guess");
    expect(clipForFeature("radio")).toBe("radio");
    expect(clipForFeature("party")).toBeNull();
    expect(CLIPS["first-song"].feature).toBeNull();
  });

  it("every caption key exists in en.json", () => {
    for (const c of Object.values(CLIPS)) expect(getPath(en, c.captionKey)).toBeTypeOf("string");
  });

  it("adds a media gallery with the clip URL and its caption", () => {
    const json = addClip(new ContainerBuilder(), "lyrics").toJSON() as any;
    const gallery = json.components.find((c: any) => c.type === 12);
    expect(gallery.items[0].media.url).toBe(clipUrl("lyrics"));
    expect(gallery.items[0].description).toBe(getPath(en, CLIPS.lyrics.captionKey));
  });
});

describe("sendWithClipFallback", () => {
  it("resends without media on 50035", async () => {
    buildWith.mockClear();
    const sent = { id: "m1" };
    const send = vi.fn().mockRejectedValueOnce(Object.assign(new Error("Invalid Form Body"), { code: 50035 })).mockResolvedValueOnce(sent);
    const result = await sendWithClipFallback({ send } as any, buildWith);
    expect(result).toBe(sent);
    expect(buildWith.mock.calls.map((c) => c[0])).toEqual([true, false]);
    expect(send).toHaveBeenCalledTimes(2);
    const second = send.mock.calls[1][0];
    expect(second.components[0].toJSON().components.some((c: any) => c.type === 12)).toBe(false);
    expect(second.allowedMentions).toEqual({ parse: [] });
  });

  it("rethrows other errors", async () => {
    buildWith.mockClear();
    const send = vi.fn().mockRejectedValue(Object.assign(new Error("Missing Permissions"), { code: 50013 }));
    await expect(sendWithClipFallback({ send } as any, buildWith)).rejects.toThrow("Missing Permissions");
    expect(buildWith).toHaveBeenCalledTimes(1);
  });

  it("merges extra payload fields", async () => {
    const send = vi.fn().mockResolvedValue({ id: "m2" });
    await sendWithClipFallback({ send } as any, buildWith, { content: "x" });
    expect(send.mock.calls[0][0].content).toBe("x");
  });
});
