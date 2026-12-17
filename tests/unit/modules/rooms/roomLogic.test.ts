import { describe, expect, it } from "vitest";
import {
  changedEntries,
  claimRefusal,
  clampLimit,
  CREATE_COOLDOWN_MS,
  creationWait,
  desiredOverwrites,
  isEmpty,
  mergeOverwrites,
  moveBetween,
  RENAME_WINDOW_MS,
  renameWait,
  renderRoomName,
  staleMemberIds,
  transferRefusal,
  type RoomAccess
} from "../../../../modules/rooms/services/roomLogic";

const GUILD = "100";
const BOT = "900";
const OWNER = "1";

function access(over: Partial<RoomAccess> = {}): RoomAccess {
  return {
    everyoneId: GUILD,
    botId: BOT,
    ownerId: OWNER,
    locked: false,
    hidden: false,
    permitted: [],
    blocked: [],
    base: { view: null, connect: null },
    ...over
  };
}

const entry = (state: RoomAccess, id: string) => desiredOverwrites(state).find((e) => e.id === id);

describe("renderRoomName", () => {
  it("fills {user} and keeps the rest", () => {
    expect(renderRoomName("{user}'s room", { user: "Ana" }, "Voice room")).toBe("Ana's room");
    expect(renderRoomName("🎮 {USER} · squad", { user: "Bo" })).toBe("🎮 Bo · squad");
  });

  it("never pings or mentions, and drops line breaks", () => {
    expect(renderRoomName("@everyone party", { user: "x" })).toBe("everyone party");
    expect(renderRoomName("<@123456> and <@&789> in <#555>", { user: "x" })).toBe("and in");
    expect(renderRoomName("line\none\r\ttwo", { user: "x" })).toBe("line one two");
  });

  it("caps the name at 100 characters", () => {
    expect(renderRoomName("{user}", { user: "a".repeat(150) })).toHaveLength(100);
  });

  it("falls back when nothing is left, or is empty without a fallback", () => {
    expect(renderRoomName("<@123>", { user: "x" }, "Voice room")).toBe("Voice room");
    expect(renderRoomName("   ", { user: "x" })).toBe("");
  });
});

describe("clampLimit", () => {
  it("keeps 0 to 99 whole", () => {
    expect(clampLimit(5)).toBe(5);
    expect(clampLimit(0)).toBe(0);
    expect(clampLimit(120)).toBe(99);
    expect(clampLimit(-3)).toBe(0);
    expect(clampLimit(4.6)).toBe(5);
    expect(clampLimit(null)).toBe(0);
    expect(clampLimit(Number.NaN)).toBe(0);
  });
});

describe("claimRefusal", () => {
  const base = { claimantId: "2", ownerId: OWNER, claimantInRoom: true, ownerInRoom: false };
  it("lets a member in the room take it when the owner left", () => {
    expect(claimRefusal(base)).toBeNull();
  });
  it("refuses the owner, someone outside, or while the owner is there", () => {
    expect(claimRefusal({ ...base, claimantId: OWNER })).toBe("alreadyOwner");
    expect(claimRefusal({ ...base, claimantInRoom: false })).toBe("notInRoom");
    expect(claimRefusal({ ...base, ownerInRoom: true })).toBe("ownerPresent");
  });
});

describe("transferRefusal", () => {
  const base = { ownerId: OWNER, newOwnerId: "2", newOwnerIsBot: false, newOwnerInRoom: true };
  it("hands the room to a person in it", () => {
    expect(transferRefusal(base)).toBeNull();
  });
  it("refuses the owner themselves, bots and people elsewhere", () => {
    expect(transferRefusal({ ...base, newOwnerId: OWNER })).toBe("self");
    expect(transferRefusal({ ...base, newOwnerIsBot: true })).toBe("bot");
    expect(transferRefusal({ ...base, newOwnerInRoom: false })).toBe("notInRoom");
  });
});

describe("creationWait", () => {
  it("waits out the cooldown after a room was made", () => {
    expect(creationWait(undefined, 1_000)).toBe(0);
    expect(creationWait(1_000, 4_000)).toBe(CREATE_COOLDOWN_MS - 3_000);
    expect(creationWait(1_000, 1_000 + CREATE_COOLDOWN_MS)).toBe(0);
  });
});

describe("renameWait", () => {
  it("allows two renames per window, then waits for the older one to expire", () => {
    const now = 1_000_000;
    expect(renameWait([], now)).toBe(0);
    expect(renameWait([now - 1_000], now)).toBe(0);
    expect(renameWait([now - 60_000, now - 1_000], now)).toBe(RENAME_WINDOW_MS - 60_000);
  });

  it("forgets renames older than the window", () => {
    const now = 5 * RENAME_WINDOW_MS;
    expect(renameWait([now - RENAME_WINDOW_MS - 1, now - 1_000], now)).toBe(0);
  });
});

describe("isEmpty", () => {
  it("ignores bots: the music bot alone doesn't keep a room", () => {
    expect(isEmpty([])).toBe(true);
    expect(isEmpty([{ bot: true }])).toBe(true);
    expect(isEmpty([{ bot: true }, { bot: false }])).toBe(false);
  });
});

describe("desiredOverwrites", () => {
  it("an open room inherits @everyone from its category and lets the owner and the bot in", () => {
    const state = access({ base: { view: false, connect: null } });
    expect(entry(state, GUILD)).toEqual({ id: GUILD, type: "role", options: { ViewChannel: false, Connect: null } });
    expect(entry(state, OWNER)?.options).toEqual({ ViewChannel: true, Connect: true });
    expect(entry(state, BOT)?.options).toEqual({ ViewChannel: true, Connect: true, ManageChannels: true, MoveMembers: true });
  });

  it("locking and hiding deny @everyone; permitted members keep both", () => {
    const state = access({ locked: true, hidden: true, permitted: ["2"] });
    expect(entry(state, GUILD)?.options).toEqual({ ViewChannel: false, Connect: false });
    expect(entry(state, "2")?.options).toEqual({ ViewChannel: true, Connect: true });
  });

  it("unlocking restores what the category says, not a blanket allow", () => {
    expect(entry(access({ locked: false, base: { view: null, connect: false } }), GUILD)?.options.Connect).toBe(false);
    expect(entry(access({ locked: false, base: { view: null, connect: true } }), GUILD)?.options.Connect).toBe(true);
  });

  it("blocks kicked members from connecting, and never lists the owner twice", () => {
    const state = access({ blocked: ["3", OWNER], permitted: [OWNER] });
    expect(entry(state, "3")?.options).toEqual({ Connect: false });
    expect(desiredOverwrites(state).filter((e) => e.id === OWNER)).toHaveLength(1);
    expect(entry(state, OWNER)?.options).toEqual({ ViewChannel: true, Connect: true });
  });
});

describe("changedEntries and staleMemberIds", () => {
  it("sends only what a lock changes", () => {
    expect(changedEntries(access(), access({ locked: true })).map((e) => e.id)).toEqual([GUILD]);
    expect(changedEntries(access(), access())).toEqual([]);
  });

  it("on a transfer, the new owner is added and the old one's overwrite goes unless permitted", () => {
    const before = access();
    const after = access({ ownerId: "2" });
    expect(changedEntries(before, after).map((e) => e.id)).toEqual(["2"]);
    expect(staleMemberIds(before, after)).toEqual([OWNER]);
    expect(staleMemberIds(before, access({ ownerId: "2", permitted: [OWNER] }))).toEqual([]);
  });

  it("a kick turns a permit into a block", () => {
    const before = access({ permitted: ["3"] });
    const { add: blocked, remove: permitted } = moveBetween(before.blocked, before.permitted, "3");
    const after = access({ permitted, blocked });
    expect(changedEntries(before, after)).toEqual([{ id: "3", type: "member", options: { Connect: false } }]);
    expect(staleMemberIds(before, after)).toEqual([]);
  });
});

describe("moveBetween", () => {
  it("adds once and removes from the other list", () => {
    expect(moveBetween(["1"], ["2", "3"], "2")).toEqual({ add: ["1", "2"], remove: ["3"] });
    expect(moveBetween(["2"], [], "2")).toEqual({ add: ["2"], remove: [] });
  });
});

describe("mergeOverwrites", () => {
  const FLAGS = { ViewChannel: 1n << 10n, Connect: 1n << 20n, ManageChannels: 1n << 4n, MoveMembers: 1n << 24n };

  it("keeps the category's overwrites and applies the room's flags on top", () => {
    const staff = { id: "500", type: "role" as const, allow: FLAGS.ViewChannel, deny: 0n };
    const everyone = { id: GUILD, type: "role" as const, allow: FLAGS.Connect, deny: FLAGS.ViewChannel };
    const merged = mergeOverwrites([staff, everyone], desiredOverwrites(access({ locked: true, base: { view: false, connect: true } })), FLAGS);
    expect(merged.find((o) => o.id === "500")).toEqual(staff);
    // Locked: Connect moves from allow to deny; the hidden view stays denied.
    expect(merged.find((o) => o.id === GUILD)).toEqual({ id: GUILD, type: "role", allow: 0n, deny: FLAGS.ViewChannel | FLAGS.Connect });
    expect(merged.find((o) => o.id === OWNER)).toEqual({ id: OWNER, type: "member", allow: FLAGS.ViewChannel | FLAGS.Connect, deny: 0n });
  });

  it("a null setting clears the flag instead of allowing or denying it", () => {
    const everyone = { id: GUILD, type: "role" as const, allow: FLAGS.Connect, deny: 0n };
    const merged = mergeOverwrites([everyone], desiredOverwrites(access()), FLAGS);
    expect(merged.find((o) => o.id === GUILD)).toEqual({ id: GUILD, type: "role", allow: 0n, deny: 0n });
  });
});
