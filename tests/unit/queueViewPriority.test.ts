import { describe, expect, it, vi } from "vitest";

vi.mock("../../services/discordPlayer", () => ({ DiscordPlayerService: { getInstance: () => ({}) } }));

import { buildQueueView } from "../../services/queueView";

function queue(tracks: Array<{ title: string; metadata?: unknown }>) {
  return {
    tracks: { toArray: () => tracks.map((t) => ({ url: "", durationMS: 60_000, requestedBy: null, ...t })) },
    metadata: {},
    currentTrack: null,
    repeatMode: 0,
    node: { getTimestamp: () => null }
  } as any;
}

const text = async (q: ReturnType<typeof queue>) => JSON.stringify((await buildQueueView(q, 0)).components.map((c) => c.toJSON()));

describe("queue view", () => {
  it("marks a Founder's priority songs and explains the mark", async () => {
    const view = await text(queue([{ title: "Ahead", metadata: { priority: true } }, { title: "Plain" }]));
    expect(view).toMatch(/Ahead · `1:00` · ⚡/);
    expect(view).not.toMatch(/Plain · `1:00` · ⚡/);
    expect(view).toContain("⚡ Priority");
  });

  it("shows no mark or legend when no song has priority", async () => {
    expect(await text(queue([{ title: "Plain" }]))).not.toContain("⚡");
  });
});
