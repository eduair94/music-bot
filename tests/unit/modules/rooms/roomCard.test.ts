import { describe, expect, it } from "vitest";
import { renderControlCard } from "../../../../modules/rooms/services/rooms";

describe("the room's control card", () => {
  it("names the owner and carries one button per action, keyed to the room", () => {
    const json = renderControlCard("777", "42").toJSON() as unknown as {
      components: { type: number; content?: string; components?: { custom_id: string }[] }[];
    };
    expect(json.components[0].content).toContain("<@42>");
    const ids = json.components.flatMap((c) => c.components?.map((b) => b.custom_id) ?? []);
    expect(ids).toEqual(["rooms:lock:777", "rooms:unlock:777", "rooms:hide:777", "rooms:unhide:777", "rooms:claim:777"]);
  });
});
