import { describe, expect, it } from "vitest";
import { panelPlacement, pinnedElsewhere } from "../../services/panelPlacement";

const panel = { channelId: "c1", messageId: "m1" };

describe("panelPlacement", () => {
  it("posts the first panel of a session", () => {
    expect(panelPlacement({ existing: null, channelId: "c1", lastMessageId: null, pinned: false })).toBe("post");
    expect(panelPlacement({ existing: null, channelId: "c1", lastMessageId: null, pinned: true })).toBe("post");
  });

  it("edits the panel while it is still the last message, otherwise moves it to the bottom", () => {
    expect(panelPlacement({ existing: panel, channelId: "c1", lastMessageId: "m1", pinned: false })).toBe("edit");
    expect(panelPlacement({ existing: panel, channelId: "c1", lastMessageId: "m9", pinned: false })).toBe("post");
  });

  it("keeps a pinned panel where it is, however far the chat has moved", () => {
    expect(panelPlacement({ existing: panel, channelId: "c1", lastMessageId: "m9", pinned: true })).toBe("edit");
  });

  it("posts in the pinned channel when the live panel is somewhere else", () => {
    expect(panelPlacement({ existing: panel, channelId: "c2", lastMessageId: "m1", pinned: true })).toBe("post");
  });
});

describe("pinnedElsewhere", () => {
  it("names the pinned channel only when the command was used in another one", () => {
    expect(pinnedElsewhere("c1", "c2")).toBe("c1");
    expect(pinnedElsewhere("c1", "c1")).toBeNull();
    expect(pinnedElsewhere(null, "c1")).toBeNull();
  });
});
