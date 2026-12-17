import { Types } from "mongoose";
import { describe, expect, it } from "vitest";
import type { IGiveaway } from "../../../../modules/giveaways/models/Giveaway";
import { cardOf, renderCard } from "../../../../modules/giveaways/services/giveawayCard";

const base: IGiveaway = {
  _id: new Types.ObjectId("65a1b2c3d4e5f60718293a4b"),
  guildId: "1",
  channelId: "2",
  messageId: "3",
  botId: "4",
  hostId: "5",
  prize: "Nitro *Classic*",
  winnerCount: 2,
  endsAt: new Date("2026-12-20T00:00:00Z"),
  requiredRoleId: "77",
  minAccountAgeDays: 30,
  boosterBonus: 2,
  entrants: [],
  entrantCount: 12,
  status: "active",
  winners: [],
  rerolled: [],
  endedAt: null,
  endedBy: null,
  createdAt: new Date("2026-12-17T00:00:00Z")
};

const json = (g: IGiveaway) => JSON.stringify(renderCard(cardOf(g)).toJSON());

describe("giveaway card", () => {
  it("shows the prize (markdown escaped), the end, the rules and the count, with Enter / Leave", () => {
    const card = renderCard(cardOf(base)).toJSON();
    const text = JSON.stringify(card);
    expect(text).toContain("Nitro \\\\*Classic\\\\*");
    expect(text).toContain(`<t:${base.endsAt.getTime() / 1000}:R>`);
    expect(text).toContain("<@&77>");
    expect(text).toContain("30 days");
    expect(text).toContain("Entrants: 12");
    expect(text).toContain("giveaways:enter:65a1b2c3d4e5f60718293a4b");
    expect(text).toContain("giveaways:leave:65a1b2c3d4e5f60718293a4b");
  });

  it("leaves the rules out when there are none", () => {
    expect(json({ ...base, requiredRoleId: null, minAccountAgeDays: 0, boosterBonus: 0 })).not.toContain("To enter");
  });

  it("ended: names the winners and rerolls, without buttons", () => {
    const text = json({ ...base, status: "ended", winners: ["10", "11"], rerolled: ["12"], endedAt: new Date("2026-12-19T00:00:00Z") });
    expect(text).toContain("Winners: <@10>, <@11>");
    expect(text).toContain("Rerolled: <@12>");
    expect(text).not.toContain("giveaways:enter");
  });

  it("ended with nobody to draw says so", () => {
    expect(json({ ...base, status: "ended", entrantCount: 0 })).toContain("No valid entrants");
  });
});

