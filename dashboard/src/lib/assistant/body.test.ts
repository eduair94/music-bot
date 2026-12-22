import { describe, expect, it } from "vitest";
import { readJson } from "./body";

const post = (body: BodyInit, headers: Record<string, string> = {}) => new Request("https://site.test/", { method: "POST", body, headers, duplex: "half" } as RequestInit);

describe("readJson", () => {
  it("reads JSON up to the limit, counted in bytes", async () => {
    expect(await readJson(post('{"a":"é"}'), 10)).toEqual({ a: "é" });
    expect(await readJson(post('{"a":"é"}'), 9)).toBeUndefined();
  });

  it("answers undefined for anything that is not JSON", async () => {
    expect(await readJson(post("{oops"), 100)).toBeUndefined();
    expect(await readJson(post(""), 100)).toBeUndefined();
  });

  it("does not believe a request about its own size, and stops reading a body that passes the limit", async () => {
    expect(await readJson(post('{"a":1}', { "content-length": "999" }), 100)).toBeUndefined();
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled++;
        c.enqueue(new Uint8Array(1_000).fill(32));
      },
    });
    expect(await readJson(post(endless), 5_000)).toBeUndefined();
    expect(pulled).toBeLessThan(20);
  });
});
