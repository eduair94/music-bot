import { describe, expect, it } from "vitest";
import { cardTicket, closeModal, renderClosed, renderLogEntry, renderPanel, renderWelcome } from "../../../../modules/tickets/services/ticketCards";
import type { IServerTicket } from "../../../../modules/tickets/models/ServerTicket";

type Json = { type: number; custom_id?: string; disabled?: boolean; content?: string; components?: Json[]; options?: { value: string }[] };

/** Every component in a card, depth first. */
function flatten(node: Json): Json[] {
  return [node, ...(node.components ?? []).flatMap(flatten)];
}

const ids = (card: { toJSON(): unknown }) =>
  flatten(card.toJSON() as Json)
    .map((c) => c.custom_id)
    .filter(Boolean);

const ticket = (over: Partial<IServerTicket> = {}): IServerTicket =>
  ({
    _id: "64b7f0c2a1b2c3d4e5f60718",
    guildId: "100",
    number: 42,
    channelId: "200",
    parentId: "300",
    mode: "thread",
    botId: "1",
    openerId: "400",
    reasonLabel: "Billing",
    status: "open",
    claimedBy: null,
    closedBy: null,
    closeReason: null,
    welcomeMessageId: null,
    openedAt: new Date("2026-12-17T00:00:00Z"),
    closedAt: null,
    events: [],
    ...over
  }) as unknown as IServerTicket;

describe("the panel", () => {
  it("shows one Open button without reasons", () => {
    expect(ids(renderPanel({ title: null, text: null, reasons: [] }))).toEqual(["tickets:open"]);
  });

  it("shows a menu of the reasons when there are some", () => {
    const card = renderPanel({ title: "Help", text: "Ask us", reasons: [{ id: "bug", label: "Bug", description: null }] });
    const menu = flatten(card.toJSON() as Json).find((c) => c.custom_id === "tickets:reason");
    expect(menu?.options?.map((o) => o.value)).toEqual(["bug"]);
    expect(ids(card)).not.toContain("tickets:open");
  });
});

describe("the welcome card", () => {
  it("offers Close and Claim for this ticket", () => {
    const card = renderWelcome(cardTicket(ticket()), ["500"]);
    expect(ids(card)).toEqual(["tickets:close:64b7f0c2a1b2c3d4e5f60718", "tickets:claim:64b7f0c2a1b2c3d4e5f60718"]);
  });

  it("disables Claim once someone claimed it", () => {
    const card = renderWelcome(cardTicket(ticket({ claimedBy: "600" })), []);
    const claim = flatten(card.toJSON() as Json).find((c) => c.custom_id?.startsWith("tickets:claim:"));
    expect(claim?.disabled).toBe(true);
  });
});

describe("the closed card", () => {
  it("offers Reopen and Delete", () => {
    const card = renderClosed(cardTicket(ticket({ status: "closed", closedBy: "400", closedAt: new Date() })));
    expect(ids(card)).toEqual(["tickets:reopen:64b7f0c2a1b2c3d4e5f60718", "tickets:delete:64b7f0c2a1b2c3d4e5f60718"]);
  });

  it("asks for an optional, bounded reason in its modal", () => {
    const modal = closeModal("abc").toJSON() as { custom_id: string; components: { components: { custom_id: string; required: boolean; max_length: number }[] }[] };
    expect(modal.custom_id).toBe("tickets:closemodal:abc");
    expect(modal.components[0].components[0]).toMatchObject({ custom_id: "reason", required: false, max_length: 300 });
  });
});

describe("the log record", () => {
  const text = (card: { toJSON(): unknown }) =>
    flatten(card.toJSON() as Json)
      .map((c) => c.content ?? "")
      .join("\n");

  it("links to the ticket while it exists, and quotes the detail", () => {
    const content = text(renderLogEntry(ticket(), { at: new Date(), by: "400", action: "closed", detail: "Solved" }));
    expect(content).toContain("https://discord.com/channels/100/200");
    expect(content).toContain("> Solved");
  });

  it("has no link once the ticket is deleted", () => {
    const content = text(renderLogEntry(ticket(), { at: new Date(), by: "400", action: "deleted", detail: null }));
    expect(content).not.toContain("https://discord.com/channels/");
  });
});
