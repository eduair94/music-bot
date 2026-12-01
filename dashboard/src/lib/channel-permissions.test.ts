import { describe, expect, it } from "vitest";
import { basePermissions, canBotPost, canView, type RawChannel } from "./channel-permissions";

const GUILD = "100";
const BOT_ROLE = "200";
const VIEW = 1024;
const SEND = 2048;
const ADMIN = 8;

const everyoneRole = (permissions: number) => ({ id: GUILD, permissions: String(permissions) });
const botRole = (permissions: number) => ({ id: BOT_ROLE, permissions: String(permissions) });
const bot = { roles: [BOT_ROLE], user: { id: "999" } };

function channel(overwrites: RawChannel["permission_overwrites"] = []): RawChannel {
  return { id: "300", name: "music", type: 0, position: 0, parent_id: null, permission_overwrites: overwrites };
}

describe("canBotPost", () => {
  it("is false when an @everyone overwrite denies View and the bot role does not allow it back", () => {
    const roles = [everyoneRole(VIEW | SEND), botRole(0)];
    const hidden = channel([{ id: GUILD, type: 0, allow: "0", deny: String(VIEW) }]);
    expect(canBotPost(hidden, bot, roles, GUILD)).toBe(false);
  });

  it("is true when a role overwrite allows Send", () => {
    const roles = [everyoneRole(VIEW), botRole(0)];
    expect(canBotPost(channel(), bot, roles, GUILD)).toBe(false);
    const allowed = channel([{ id: BOT_ROLE, type: 0, allow: String(SEND), deny: "0" }]);
    expect(canBotPost(allowed, bot, roles, GUILD)).toBe(true);
  });

  it("is true for an Administrator role, whatever the overwrites say", () => {
    const roles = [everyoneRole(0), botRole(ADMIN)];
    const locked = channel([{ id: GUILD, type: 0, allow: "0", deny: String(VIEW | SEND) }]);
    expect(canBotPost(locked, bot, roles, GUILD)).toBe(true);
  });

  it("is true when the channel has no overwrites and the server-wide permissions include both bits", () => {
    expect(canBotPost(channel(), bot, [everyoneRole(VIEW | SEND), botRole(0)], GUILD)).toBe(true);
    expect(canBotPost(channel(), bot, [everyoneRole(0), botRole(VIEW | SEND)], GUILD)).toBe(true);
  });

  it("is false when Send Messages is missing even though the bot can view the channel", () => {
    expect(canBotPost(channel(), bot, [everyoneRole(VIEW), botRole(0)], GUILD)).toBe(false);
    const sendDenied = channel([{ id: BOT_ROLE, type: 0, allow: "0", deny: String(SEND) }]);
    expect(canBotPost(sendDenied, bot, [everyoneRole(VIEW | SEND), botRole(0)], GUILD)).toBe(false);
  });

  it("lets a role overwrite give View back after an @everyone deny", () => {
    const roles = [everyoneRole(VIEW | SEND), botRole(0)];
    const withBotAllow = channel([
      { id: GUILD, type: 0, allow: "0", deny: String(VIEW) },
      { id: BOT_ROLE, type: 0, allow: String(VIEW), deny: "0" }
    ]);
    expect(canBotPost(withBotAllow, bot, roles, GUILD)).toBe(true);
  });

  it("lets a member overwrite for the bot win over role overwrites", () => {
    const roles = [everyoneRole(VIEW | SEND), botRole(0)];
    const roleDenies = [{ id: BOT_ROLE, type: 0, allow: "0", deny: String(SEND) }];
    expect(canBotPost(channel(roleDenies), bot, roles, GUILD)).toBe(false);
    const memberAllows = [...roleDenies, { id: "999", type: 1, allow: String(SEND), deny: "0" }];
    expect(canBotPost(channel(memberAllows), bot, roles, GUILD)).toBe(true);
  });

  it("ignores overwrites of roles the bot does not have", () => {
    const roles = [everyoneRole(VIEW | SEND), botRole(0)];
    const otherRoleDenies = channel([{ id: "555", type: 0, allow: "0", deny: String(VIEW | SEND) }]);
    expect(canBotPost(otherRoleDenies, bot, roles, GUILD)).toBe(true);
  });
});

describe("canView / basePermissions (shared with the meta route)", () => {
  const roles = [everyoneRole(VIEW), botRole(SEND)];

  it("adds up @everyone and the member's roles into base permissions", () => {
    expect(basePermissions(roles, new Set([BOT_ROLE]), GUILD)).toBe(BigInt(VIEW | SEND));
    expect(basePermissions(roles, new Set(), GUILD)).toBe(BigInt(VIEW));
  });

  it("hides a channel denied to @everyone from a member without an allow", () => {
    const hidden = channel([{ id: GUILD, type: 0, allow: "0", deny: String(VIEW) }]);
    expect(canView(hidden, BigInt(VIEW), GUILD, new Set(), "u1")).toBe(false);
    expect(canView(hidden, BigInt(VIEW), GUILD, new Set([BOT_ROLE]), "u1")).toBe(false);
  });

  it("shows it again with a role or member allow, and always to Administrators", () => {
    const hidden = channel([
      { id: GUILD, type: 0, allow: "0", deny: String(VIEW) },
      { id: "r1", type: 0, allow: String(VIEW), deny: "0" },
      { id: "u2", type: 1, allow: String(VIEW), deny: "0" }
    ]);
    expect(canView(hidden, BigInt(VIEW), GUILD, new Set(["r1"]), "u1")).toBe(true);
    expect(canView(hidden, BigInt(VIEW), GUILD, new Set(), "u2")).toBe(true);
    expect(canView(hidden, BigInt(ADMIN), GUILD, new Set(), "u1")).toBe(true);
  });

  it("treats malformed permission strings as no permissions", () => {
    expect(basePermissions([{ id: GUILD, permissions: "not-a-number" }], new Set(), GUILD)).toBe(BigInt(0));
  });
});
