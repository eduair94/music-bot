import { describe, expect, it } from "vitest";
import { collectionNameError, isCollectionId } from "./collections";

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
