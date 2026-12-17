import { describe, expect, it } from "vitest";
import { hierarchyRefusal, type HierarchyInput } from "../../../../modules/moderation/services/hierarchyLogic";

const base: HierarchyInput = {
  actorId: "mod",
  targetId: "member",
  ownerId: "owner",
  botId: "bot",
  actorTop: 10,
  botTop: 20,
  targetTop: 5,
  botActs: true
};

describe("hierarchyRefusal", () => {
  it("lets a moderator act on a lower-ranked member", () => {
    expect(hierarchyRefusal(base)).toBeNull();
  });

  it("refuses the moderator themselves, the bot and the server owner", () => {
    expect(hierarchyRefusal({ ...base, targetId: "mod" })).toBe("self");
    expect(hierarchyRefusal({ ...base, targetId: "bot" })).toBe("bot");
    expect(hierarchyRefusal({ ...base, targetId: "owner" })).toBe("owner");
  });

  it("refuses a member ranked at or above the moderator", () => {
    expect(hierarchyRefusal({ ...base, targetTop: 10 })).toBe("moderatorRank");
    expect(hierarchyRefusal({ ...base, targetTop: 15 })).toBe("moderatorRank");
  });

  it("lets the owner act on anyone below the bot, whatever their own roles", () => {
    expect(hierarchyRefusal({ ...base, actorId: "owner", actorTop: 0, targetTop: 15 })).toBeNull();
    expect(hierarchyRefusal({ ...base, actorId: "owner", actorTop: 0, targetTop: 20 })).toBe("botRank");
  });

  it("refuses a member at or above the bot when Discord performs the action", () => {
    const highMod = { ...base, actorTop: 30 };
    expect(hierarchyRefusal({ ...highMod, targetTop: 20 })).toBe("botRank");
    expect(hierarchyRefusal({ ...highMod, targetTop: 25 })).toBe("botRank");
  });

  it("ignores the bot's rank for warnings and notes", () => {
    expect(hierarchyRefusal({ ...base, actorTop: 30, targetTop: 25, botActs: false })).toBeNull();
  });

  it("allows acting on someone who left the server (a ban by ID)", () => {
    expect(hierarchyRefusal({ ...base, targetTop: null })).toBeNull();
    expect(hierarchyRefusal({ ...base, targetTop: null, targetId: "mod" })).toBe("self");
  });

  it("refuses to time out an administrator", () => {
    expect(hierarchyRefusal({ ...base, isTimeout: true, targetIsAdmin: true })).toBe("administrator");
    expect(hierarchyRefusal({ ...base, isTimeout: false, targetIsAdmin: true })).toBeNull();
  });
});
