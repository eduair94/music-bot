import { describe, expect, it } from "vitest";
import { MAX_IMAGE_BYTES } from "./images";
import { parseChatRequest } from "./validate";

const ok = { messages: [{ role: "user", content: "hola" }], context: { path: "/" } };

describe("parseChatRequest", () => {
  it("accepts a minimal request and drops unknown keys", () => {
    expect(parseChatRequest({ ...ok, extra: 1, context: { path: "/", x: 2 } })).toEqual({ ok: true, value: ok });
  });

  it("drops unknown keys inside messages", () => {
    const r = parseChatRequest({ ...ok, messages: [{ role: "user", content: "hola", id: 7 }] });
    expect(r).toEqual({ ok: true, value: ok });
  });

  it("accepts a full alternating history of 19 messages within the caps", () => {
    const messages = Array.from({ length: 19 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: "x".repeat(i % 2 ? 100 : 500) }));
    expect(parseChatRequest({ ...ok, messages }).ok).toBe(true);
  });

  it("accepts the boundary lengths (1000 user, 1500 assistant) and a 199-char path tail", () => {
    const messages = [
      { role: "user", content: "x".repeat(1000) },
      { role: "assistant", content: "y".repeat(1500) },
      { role: "user", content: "z" },
    ];
    expect(parseChatRequest({ messages, context: { path: "/" + "a".repeat(199) } }).ok).toBe(true);
  });

  it("refuses 20 messages: alternating from user ends on assistant, so 19 is the longest valid history", () => {
    const twenty = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: "x" }));
    expect(parseChatRequest({ ...ok, messages: twenty }).ok).toBe(false);
  });

  it("accepts realistic paths", () => {
    for (const path of ["/", "/commands", "/dashboard/123/settings", "/es/guias/ai-dj", "/docs/a.b-c_d%20e"]) {
      expect(parseChatRequest({ ...ok, context: { path } }).ok, path).toBe(true);
    }
  });

  it("accepts images on a question, up to three each and four in all, and finds out their type itself", () => {
    const jpeg = btoa("\xff\xd8\xff\xe0 a photo");
    const ask = (...images: unknown[]) => ({ role: "user", content: "what is this?", images });
    const r = parseChatRequest({ ...ok, messages: [ask(jpeg)] });
    expect(r).toMatchObject({ ok: true, value: { messages: [{ role: "user", content: "what is this?", images: [{ type: "image/jpeg", data: jpeg }] }] } });
    const accepts = (...messages: unknown[]) => parseChatRequest({ ...ok, messages }).ok;
    const reply = { role: "assistant", content: "ok" };
    expect(accepts(ask(jpeg, jpeg, jpeg), reply, ask(jpeg))).toBe(true);
    expect(accepts(ask(jpeg, jpeg, jpeg), reply, ask(jpeg, jpeg))).toBe(false);
    expect(accepts(ask(jpeg, jpeg, jpeg, jpeg))).toBe(false);
    expect(accepts({ ...ask(jpeg), content: "" })).toBe(false);
    expect(accepts(ask(jpeg), { ...reply, images: [jpeg] }, ask())).toBe(false);
  });

  it("refuses the whole request for one bad image, so none is dropped in silence", () => {
    const jpeg = btoa("\xff\xd8\xff\xe0 a photo");
    const svg = btoa('<svg xmlns="http://www.w3.org/2000/svg"/>');
    const big = btoa("\xff\xd8\xff\xe0".padEnd(MAX_IMAGE_BYTES + 3, "x"));
    for (const bad of [svg, big, "data:image/jpeg;base64,/9j/", { type: "url", url: "http://169.254.169.254/" }, null]) {
      expect(parseChatRequest({ ...ok, messages: [{ role: "user", content: "look", images: [jpeg, bad] }] }).ok).toBe(false);
    }
    expect(parseChatRequest({ ...ok, messages: [{ role: "user", content: "look", images: "x" }] }).ok).toBe(false);
  });

  it.each([
    ["no messages", { ...ok, messages: [] }],
    ["21 messages", { ...ok, messages: Array.from({ length: 21 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: "x" })) }],
    ["starts with assistant", { ...ok, messages: [{ role: "assistant", content: "x" }, { role: "user", content: "y" }] }],
    ["last is assistant", { ...ok, messages: [{ role: "user", content: "x" }, { role: "assistant", content: "y" }] }],
    ["two users in a row", { ...ok, messages: [{ role: "user", content: "x" }, { role: "user", content: "y" }] }],
    ["empty user text", { ...ok, messages: [{ role: "user", content: "" }] }],
    ["user text 1001", { ...ok, messages: [{ role: "user", content: "x".repeat(1001) }] }],
    ["assistant text 1501", { ...ok, messages: [{ role: "user", content: "a" }, { role: "assistant", content: "x".repeat(1501) }, { role: "user", content: "b" }] }],
    ["total over 12000", { ...ok, messages: Array.from({ length: 19 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: "x".repeat(i % 2 ? 1500 : 1000) })) }],
    ["path without slash", { ...ok, context: { path: "admin" } }],
    ["path with query", { ...ok, context: { path: "/x?y=1" } }],
    ["role system", { ...ok, messages: [{ role: "system", content: "x" }] }],
    ["path with a backslash", { ...ok, context: { path: "/\\evil" } }],
    ["path longer than 200", { ...ok, context: { path: "/" + "a".repeat(200) } }],
    ["path with hash", { ...ok, context: { path: "/x#y" } }],
    ["path with space", { ...ok, context: { path: "/a b" } }],
    ["path with trailing newline", { ...ok, context: { path: "/x\n" } }],
    ["missing context", { messages: ok.messages }],
    ["context not an object", { ...ok, context: "/" }],
    ["path not a string", { ...ok, context: { path: 5 } }],
    ["messages not an array", { ...ok, messages: "hola" }],
    ["message not an object", { ...ok, messages: ["hola"] }],
    ["message null", { ...ok, messages: [null] }],
    ["content not a string", { ...ok, messages: [{ role: "user", content: 5 }] }],
    ["body null", null],
    ["body array", []],
    ["body string", "x"],
    ["body undefined", undefined],
  ])("refuses %s", (_, body) => {
    const r = parseChatRequest(body);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(typeof r.error).toBe("string");
  });

  it("does not trim or alter the text it keeps", () => {
    const r = parseChatRequest({ ...ok, messages: [{ role: "user", content: "  hola  " }] });
    expect(r).toEqual({ ok: true, value: { ...ok, messages: [{ role: "user", content: "  hola  " }] } });
  });

  it("keeps a known page language and drops an unknown one without refusing", () => {
    expect(parseChatRequest({ ...ok, context: { path: "/", locale: "es" } })).toEqual({ ok: true, value: { ...ok, context: { path: "/", locale: "es" } } });
    expect(parseChatRequest({ ...ok, context: { path: "/", locale: "xx" } })).toEqual({ ok: true, value: ok });
    expect(parseChatRequest({ ...ok, context: { path: "/", locale: 7 } })).toEqual({ ok: true, value: ok });
  });
});
