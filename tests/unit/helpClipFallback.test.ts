import { describe, expect, it, vi } from "vitest";
import { withClipFallback } from "../../services/clipMedia";
import "../../services/helpMenu";
import { getComponentHandler } from "../../structs/componentRouter";

const refused = () => Object.assign(new Error("Invalid Form Body"), { code: 50035 });
const hasGallery = (payload: any) => JSON.stringify(payload.components.map((c: any) => c.toJSON())).includes('"type":12');

describe("withClipFallback", () => {
  it("runs again without the clip when Discord refuses the payload", async () => {
    const run = vi.fn(async (withClip: boolean) => {
      if (withClip) throw refused();
      return "sent";
    });
    expect(await withClipFallback(run)).toBe("sent");
    expect(run.mock.calls).toEqual([[true], [false]]);
  });

  it("rethrows any other error without retrying", async () => {
    const run = vi.fn(async () => {
      throw Object.assign(new Error("Missing Access"), { code: 50001 });
    });
    await expect(withClipFallback(run)).rejects.toThrow("Missing Access");
    expect(run).toHaveBeenCalledOnce();
  });
});

describe("help menu", () => {
  it("shows a category without its clip when Discord refuses the clip", async () => {
    const update = vi.fn(async (payload: any) => {
      if (hasGallery(payload)) throw refused();
    });
    const interaction = {
      client: { user: { username: "Bypass" } },
      isButton: () => false,
      isStringSelectMenu: () => true,
      values: ["music"],
      update
    };
    const { handler, args } = getComponentHandler("help:cat")!;
    await handler(interaction as any, args);
    expect(update).toHaveBeenCalledTimes(2);
    expect(hasGallery(update.mock.calls[1][0])).toBe(false);
  });
});
