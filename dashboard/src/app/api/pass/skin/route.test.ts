import { beforeEach, describe, expect, it, vi } from "vitest";

const sessionUserId = vi.fn();
const setSkin = vi.fn();
vi.mock("@/lib/releases", () => ({ sessionUserId: () => sessionUserId() }));
vi.mock("@/lib/pass", () => ({ setSkin: (...args: unknown[]) => setSkin(...args) }));

import { PUT } from "./route";

const put = (body: string, origin = "https://site.test") =>
  PUT(new Request("https://site.test/api/pass/skin", { method: "PUT", body, headers: { host: "site.test", origin } }));

beforeEach(() => {
  vi.clearAllMocks();
  sessionUserId.mockResolvedValue("42");
  setSkin.mockResolvedValue(true);
});

describe("PUT /api/pass/skin", () => {
  it("stores a known skin, or none, for the signed-in person", async () => {
    expect((await put('{"skin":"radio"}')).status).toBe(200);
    expect(setSkin).toHaveBeenLastCalledWith("42", "radio");
    expect((await put('{"skin":null}')).status).toBe(200);
    expect(setSkin).toHaveBeenLastCalledWith("42", null);
  });

  it("refuses anything else without writing", async () => {
    for (const body of ['{"skin":"toString"}', '{"skin":{"$ne":null}}', "{}", "not json"]) expect((await put(body)).status, body).toBe(400);
    expect((await put('{"skin":"radio"}', "https://evil.test")).status).toBe(403);
    sessionUserId.mockResolvedValue(null);
    expect((await put('{"skin":"radio"}')).status).toBe(401);
    expect(setSkin).not.toHaveBeenCalled();
  });

  it("says a locked skin is locked, and that the database is down", async () => {
    setSkin.mockResolvedValue(false);
    expect((await put('{"skin":"radio"}')).status).toBe(403);
    setSkin.mockRejectedValue(new Error("down"));
    expect((await put('{"skin":"radio"}')).status).toBe(503);
  });
});
