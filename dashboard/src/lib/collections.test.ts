import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ count: 0, more: false, created: [] as unknown[] }));
vi.mock("./mongodb", () => ({ connectToDatabase: async () => undefined }));
vi.mock("./models/Collection", () => ({
  Collection: {
    countDocuments: vi.fn(async () => db.count),
    findOne: vi.fn(async () => null),
    create: vi.fn(async (doc: unknown) => (db.created.push(doc), doc)),
  },
}));
// Whether the member has the Founder more_playlists perk (Patreon or a support-server boost).
vi.mock("./collection-limit", () => ({ hasMorePlaylists: vi.fn(async () => db.more) }));

import { Collection } from "./models/Collection";
import { addTracks, collectionNameError, createCollection, isCollectionId } from "./collections";

describe("collection helpers", () => {
  it("validates names like the routes did", () => {
    expect(collectionNameError("")).toBe("Collection name is required");
    expect(collectionNameError("   ")).toBe("Collection name is required");
    expect(collectionNameError("x".repeat(101))).toBe("Collection name must be 100 characters or less");
    expect(collectionNameError("Gym")).toBeNull();
  });

  it("rejects names that are not strings", () => {
    expect(collectionNameError(undefined)).toBe("Collection name is required");
    expect(collectionNameError(null)).toBe("Collection name is required");
    expect(collectionNameError(42)).toBe("Collection name is required");
  });

  it("recognises collection ids", () => {
    expect(isCollectionId("64b7f0c2a1b2c3d4e5f60718")).toBe(true);
    expect(isCollectionId("nope")).toBe(false);
    expect(isCollectionId(42)).toBe(false);
  });
});

describe("createCollection limits (the bot's numbers, shared/collectionLimits)", () => {
  beforeEach(() => {
    Object.assign(db, { count: 0, more: false, created: [] });
  });

  it("creates one below the limit", async () => {
    db.count = 49;
    expect((await createCollection("u1", { name: "Gym" })).ok).toBe(true);
    expect(db.created).toHaveLength(1);
  });

  it("refuses the 51st without Founder, naming the count and the Founder number", async () => {
    db.count = 50;
    const result = await createCollection("u1", { name: "Gym" });
    expect(result).toEqual({
      ok: false,
      status: 400,
      error: "You have 50 collections; without Founder you can keep up to 50. Founders can save up to 500.",
    });
    expect(db.created).toHaveLength(0);
  });

  it("lets a Founder keep up to 500", async () => {
    db.more = true;
    db.count = 120;
    expect((await createCollection("u1", { name: "Gym" })).ok).toBe(true);
    db.count = 500;
    expect(await createCollection("u1", { name: "Gym" })).toEqual({
      ok: false,
      status: 400,
      error: "You've reached the maximum number of collections (500).",
    });
  });

  it("keeps at most 1,000 songs of a new collection", async () => {
    const tracks = Array.from({ length: 1200 }, (_, i) => ({ title: `t${i}`, url: `https://x/${i}` }));
    await createCollection("u1", { name: "Big", tracks });
    expect((db.created[0] as { tracks: unknown[] }).tracks).toHaveLength(1000);
  });
});

describe("addTracks", () => {
  it("refuses songs past the 1,000 a collection keeps", async () => {
    const doc = { tracks: Array.from({ length: 999 }, () => ({})), save: vi.fn(async () => undefined) };
    vi.mocked(Collection.findOne).mockResolvedValueOnce(doc as never);
    const two = [
      { title: "a", url: "https://x/a" },
      { title: "b", url: "https://x/b" },
    ];
    expect(await addTracks("u1", "64b7f0c2a1b2c3d4e5f60718", two)).toEqual({
      ok: false,
      status: 400,
      error: "A collection keeps up to 1,000 songs; this one has 999.",
    });
    expect(doc.save).not.toHaveBeenCalled();
  });
});
