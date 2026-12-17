import { describe, expect, it } from "vitest";
import { withEntryPoint } from "../../structs/commandRegistry";

// With Activities on, Discord refuses a bulk command overwrite that drops the
// app's Primary Entry Point command (error 50240): it must be sent back.

const slash = [{ name: "play", type: 1 }, { name: "dj", type: 1 }];

describe("withEntryPoint", () => {
  it("sends the registered Activity launcher back with the commands", () => {
    const launcher = { id: "1", name: "launch", type: 4, handler: 2 };
    const registered = [{ id: "2", name: "play", type: 1 }, launcher];
    expect(withEntryPoint(slash, registered)).toEqual([...slash, launcher]);
  });

  it("changes nothing for an app without Activities", () => {
    expect(withEntryPoint(slash, [{ name: "play", type: 1 }])).toBe(slash);
    expect(withEntryPoint(slash, [])).toBe(slash);
  });
});
