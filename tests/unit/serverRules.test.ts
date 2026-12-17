import { describe, expect, it } from "vitest";
import { serverRuleRefusal } from "../../utils/serverRules";

const base = { blacklistedUsers: [] as string[], allowedTextChannels: [] as string[], disabledCommands: [] as string[] };
const member = { userId: "u1", isManager: false, channelId: "c1", parentId: null };

describe("serverRuleRefusal", () => {
  it("refuses a blacklisted user, even a manager", () => {
    expect(serverRuleRefusal({ ...base, blacklistedUsers: ["u1"] }, { ...member, isManager: true }, "guess")).toBe("blacklisted");
  });

  it("refuses outside the allowed text channels", () => {
    expect(serverRuleRefusal({ ...base, allowedTextChannels: ["c9"] }, member, "guess")).toBe("channelNotAllowed");
  });

  it("lets a thread inherit its parent's permission", () => {
    expect(serverRuleRefusal({ ...base, allowedTextChannels: ["c9"] }, { ...member, channelId: "t1", parentId: "c9" }, "guess")).toBeNull();
  });

  it("refuses a disabled command", () => {
    expect(serverRuleRefusal({ ...base, disabledCommands: ["guess"] }, member, "guess")).toBe("commandDisabled");
  });

  it("lets managers past channel and disabled-command rules", () => {
    const settings = { ...base, allowedTextChannels: ["c9"], disabledCommands: ["guess"] };
    expect(serverRuleRefusal(settings, { ...member, isManager: true }, "guess")).toBeNull();
  });

  it("refuses nothing when the server has no rules", () => {
    expect(serverRuleRefusal(base, member, "guess")).toBeNull();
  });

  it("refuses a command of a module the server turned off, managers included", () => {
    const settings = { ...base, disabledModules: ["economy"] };
    expect(serverRuleRefusal(settings, member, "daily", "economy")).toBe("moduleDisabled");
    expect(serverRuleRefusal(settings, { ...member, isManager: true }, "daily", "economy")).toBe("moduleDisabled");
  });

  it("leaves commands of other modules and core commands alone", () => {
    const settings = { ...base, disabledModules: ["economy"] };
    expect(serverRuleRefusal(settings, member, "ban", "moderation")).toBeNull();
    expect(serverRuleRefusal(settings, member, "play")).toBeNull();
  });

  it("tolerates settings saved before these fields existed", () => {
    expect(serverRuleRefusal({} as typeof base, member, "guess")).toBeNull();
  });
});
