import { describe, expect, it, vi } from "vitest";
import { PREMIUM_TIERS, getTierFromPledge } from "../../shared/types";
import { FOUNDER_MAX_COLLECTIONS, MAX_COLLECTION_TRACKS, MAX_COLLECTIONS_PER_USER } from "../../services/collection";
import { DEFAULT_MAX_QUEUE_SIZE, FOUNDER_MAX_QUEUE_SIZE } from "../../shared/queueLimits";
import { buildPerksOverview } from "../../utils/perksEmbed";

describe("premium tiers", () => {
  it("gives the $3 paid tier everything the pricing page promises", () => {
    expect(getTierFromPledge(300)).toBe("basic");
    expect(PREMIUM_TIERS.basic).toMatchObject({ audioBitrate: 320, audioFilters: true, stayMode: true });
  });

  it("keeps the free tier at 128kbps", () => {
    expect(PREMIUM_TIERS.free).toMatchObject({ audioBitrate: 128, audioFilters: false, stayMode: false });
  });
});

describe("/perks view", () => {
  const embed = buildPerksOverview().toJSON();
  const text = JSON.stringify(embed);

  it("shows only the two plans that exist on Patreon", () => {
    expect(embed.fields?.map((f) => f.name)).toEqual(["Free — $0", "Founder / Beta Tester — $3/month"]);
  });

  it("quotes the real quality and the Patreon link", () => {
    // 256 kbps is the highest rate Discord delivers without loss (services/audioEncoder.ts).
    expect(text).toContain("256kbps");
    expect(text).not.toContain("320kbps");
    expect(text).not.toContain("192kbps");
    expect(text).toContain("https://www.patreon.com/c/u36360623");
    expect(text).toContain("50");
  });

  it("promises only what the code does, with the numbers it enforces", () => {
    const [free, founder] = (embed.fields ?? []).map((f) => f.value);
    expect(free).toContain(`Queue up to ${DEFAULT_MAX_QUEUE_SIZE} songs`);
    expect(free).toContain(`${MAX_COLLECTIONS_PER_USER} saved playlists, up to ${MAX_COLLECTION_TRACKS} songs each`);
    expect(founder).toMatch(/priority queue/i);
    expect(founder).toContain(`Queue up to ${FOUNDER_MAX_QUEUE_SIZE} songs`);
    expect(founder).toContain(`Up to ${FOUNDER_MAX_COLLECTIONS} saved playlists`);
    // Saved playlists have a ceiling, and /effects is free for everyone.
    expect(text).not.toMatch(/unlimited/i);
    expect(founder).not.toMatch(/filters/i);
    expect(text).not.toMatch(/exclusive commands|early access/i);
  });
});

describe("/perks user", () => {
  it("lists a Founder's real perks and the bitrate the encoder really sends", async () => {
    const { PatreonService } = await import("../../services/patreon");
    const perks = (await import("../../commands/perks")).default;
    const patreon = PatreonService.getInstance();
    const spies = [
      vi.spyOn(patreon, "isPremiumUser").mockResolvedValue(true),
      vi.spyOn(patreon, "getAudioBitrate").mockResolvedValue(320),
      vi.spyOn(patreon, "getPremiumFeatures").mockResolvedValue({
        isPremium: true,
        isFounder: true,
        tier: "Founder",
        features: ["stay_24_7", "priority_queue", "bigger_queue", "more_playlists"]
      })
    ];
    const reply = vi.fn();
    await perks.execute({ options: { getSubcommand: () => "user" }, user: { id: "u1" }, reply } as any);

    const text = JSON.stringify(reply.mock.calls[0][0].embeds[0].toJSON());
    expect(text).toContain("Audio: 256kbps");
    expect(text).toContain("Priority Queue");
    expect(text).toContain("More Saved Playlists");
    expect(text).not.toMatch(/filters|320/i);
    spies.forEach((s) => s.mockRestore());
  });
});
