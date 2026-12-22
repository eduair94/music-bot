import { describe, expect, it } from "vitest";
import type { UiMessage } from "../../lib/assistant/chat-model";
import { MAX_IMAGE_BYTES } from "../../lib/assistant/images";
import { MAX_TOTAL_CHARS, parseChatRequest } from "../../lib/assistant/validate";
import { buildOutgoing } from "./history";
import { attachImages, base64Of, IMAGE_NOTES_CHARS } from "./outgoingImages";

const ref = (id: string) => ({ id, w: 100, h: 50 });
const JPEG = [0xff, 0xd8, 0xff, 0xe0];
const picture = (id: string) => new Blob([new Uint8Array(JPEG), `picture of ${id}`], { type: "image/jpeg" });
const data = async (id: string) => base64Of(picture(id));
const load = async (id: string) => (id.startsWith("gone") ? null : picture(id));
const user = (id: string, text: string, ...images: string[]): UiMessage => ({ id, role: "user", text, ...(images.length ? { images: images.map(ref) } : {}) });
const bot = (id: string, text = "ok"): UiMessage => ({ id, role: "assistant", text });
const send = async (messages: UiMessage[], note = "") => {
  const out = await attachImages(buildOutgoing(messages, note), load);
  expect(parseChatRequest({ messages: out, context: { path: "/" } }).ok).toBe(true);
  return out;
};

describe("base64Of", () => {
  it("survives a picture larger than one call can take", async () => {
    const bytes = new Uint8Array(300_001).map((_, i) => i % 256);
    expect(Buffer.from(await base64Of(new Blob([bytes])), "base64").equals(Buffer.from(bytes))).toBe(true);
  });
});

describe("the images of a request", () => {
  it("go with the question they belong to", async () => {
    expect(await send([user("1", "what is this?", "a", "b")])).toEqual([{ role: "user", content: "what is this?", images: [await data("a"), await data("b")] }]);
  });

  it("are the newest four; older ones are mentioned, never silently left out", async () => {
    const out = await send([user("1", "one", "a", "b", "c"), bot("2"), user("3", "two", "d"), bot("4"), user("5", "three", "e", "f")]);
    expect(out.map((m) => m.images?.length ?? 0)).toEqual([1, 0, 1, 0, 2]);
    expect(out[0]).toEqual({ role: "user", content: "one [An image was attached here. You saw it when you answered, but it is not attached again.]", images: [await data("c")] });
    expect(out[4].content).toBe("three");
  });

  it("that are not in this browser are mentioned: seen before on an earlier question, missing on this one", async () => {
    const out = await send([user("1", "one", "gone-1"), bot("2"), user("3", "and this?", "gone-2", "a")]);
    expect(out[0]).toEqual({ role: "user", content: "one [An image was attached here. You saw it when you answered, but it is not attached again.]" });
    expect(out[2].content).toContain("not available");
    expect(out[2].images).toEqual([await data("a")]);
  });

  it("too large for the server count as missing instead of failing the question", async () => {
    const big = new Blob([new Uint8Array(JPEG), new Uint8Array(MAX_IMAGE_BYTES)]);
    const [only] = await attachImages(buildOutgoing([user("1", "look", "a")]), async () => big);
    expect(only.images).toBeUndefined();
    expect(only.content).toContain("not available");
  });

  it("stay with two questions merged into one, inside the server's cap per message", async () => {
    const [only] = await send([user("1", "first", "a", "b"), bot("2", ""), user("3", "second", "c", "d")]);
    expect(only.content).toContain("first\nsecond");
    expect(only.images).toEqual([await data("b"), await data("c"), await data("d")]);
  });

  it("never push the text over the server's limits", async () => {
    const turns = Array.from({ length: 6 }, (_, i) => [user(`q${i}`, "u".repeat(1000), "gone-x", "a", "b"), bot(`a${i}`, "a".repeat(1500))]).flat();
    const out = await send([...turns, user("last", "z".repeat(1000), "a", "b", "c")], `[${"n".repeat(398)}]`);
    expect(out.reduce((n, m) => n + m.content.length, 0)).toBeLessThanOrEqual(MAX_TOTAL_CHARS);
    expect(IMAGE_NOTES_CHARS).toBeLessThan(MAX_TOTAL_CHARS);
  });
});
