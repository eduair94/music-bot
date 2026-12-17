import { describe, expect, it } from "vitest";
import {
  addReason,
  allowed,
  canOpen,
  cleanCloseReason,
  cleanRename,
  isStaff,
  MAX_REASONS,
  reasonId,
  removeReason,
  RENAME_WINDOW_MS,
  renameWait,
  slug,
  ticketChannelName,
  ticketNumber,
  ticketThreadName,
  type TicketAction
} from "../../../../modules/tickets/services/ticketRules";

const ACTIONS: TicketAction[] = ["close", "reopen", "claim", "add", "remove", "rename", "delete"];

describe("who is staff", () => {
  it("is a member with Manage Server, or with one of the staff roles", () => {
    expect(isStaff([], [], true)).toBe(true);
    expect(isStaff(["r1", "r2"], ["r2"], false)).toBe(true);
    expect(isStaff(["r1"], ["r2"], false)).toBe(false);
    expect(isStaff(["r1"], [], false)).toBe(false);
  });
});

describe("what each member may do to a ticket", () => {
  it("lets staff do everything", () => {
    for (const action of ACTIONS) expect(allowed(action, { isStaff: true, isOpener: false })).toBe(true);
  });

  it("lets the opener close their own ticket and nothing else", () => {
    for (const action of ACTIONS) expect(allowed(action, { isStaff: false, isOpener: true })).toBe(action === "close");
  });

  it("lets anyone else do nothing", () => {
    for (const action of ACTIONS) expect(allowed(action, { isStaff: false, isOpener: false })).toBe(false);
  });
});

describe("how many tickets a member may have open", () => {
  it("allows opening below the limit only", () => {
    expect(canOpen(0, 1)).toBe(true);
    expect(canOpen(1, 1)).toBe(false);
    expect(canOpen(2, 3)).toBe(true);
    expect(canOpen(3, 3)).toBe(false);
  });

  it("treats a broken limit as one", () => {
    expect(canOpen(0, 0)).toBe(true);
    expect(canOpen(1, 0)).toBe(false);
  });
});

describe("ticket names", () => {
  it("pads the number to four digits and keeps longer ones whole", () => {
    expect(ticketNumber(42)).toBe("0042");
    expect(ticketNumber(12345)).toBe("12345");
  });

  it("names threads with the member's name as typed, on one line", () => {
    expect(ticketThreadName(42, "Alice")).toBe("🎫 0042 · Alice");
    expect(ticketThreadName(7, "  two\nlines  ")).toBe("🎫 0007 · two lines");
    expect(ticketThreadName(7, "")).toBe("🎫 0007");
    expect(ticketThreadName(1, "x".repeat(300)).length).toBeLessThanOrEqual(100);
  });

  it("names channels as Discord would: lowercase words joined by dashes", () => {
    expect(ticketChannelName(42, "Alice Smith")).toBe("ticket-0042-alice-smith");
    expect(ticketChannelName(42, "!!!")).toBe("ticket-0042");
    expect(ticketChannelName(42, "Ünïcødé ok")).toBe("ticket-0042-ünïcødé-ok");
    expect(ticketChannelName(1, "a".repeat(300)).length).toBeLessThanOrEqual(100);
  });

  it("slugs without leading, trailing or doubled dashes", () => {
    expect(slug("--Hello   World--")).toBe("hello-world");
    expect(slug("a--b")).toBe("a-b");
    expect(slug("abc-def", 4)).toBe("abc");
  });

  it("cleans a rename for the ticket's kind, or refuses an empty one", () => {
    expect(cleanRename("  Billing  issue ", "thread")).toBe("Billing issue");
    expect(cleanRename("Billing issue", "channel")).toBe("billing-issue");
    expect(cleanRename("   ", "thread")).toBeNull();
    expect(cleanRename("***", "channel")).toBeNull();
  });
});

describe("rename rate limit (two per 10 minutes)", () => {
  const now = 1_000_000_000;

  it("lets the first two renames through", () => {
    expect(renameWait([], now)).toBe(0);
    expect(renameWait([now - 1000], now)).toBe(0);
  });

  it("makes a third wait until the older of the last two leaves the window", () => {
    const history = [now - 4 * 60_000, now - 60_000];
    expect(renameWait(history, now)).toBe(RENAME_WINDOW_MS - 4 * 60_000);
  });

  it("forgets renames older than the window", () => {
    expect(renameWait([now - RENAME_WINDOW_MS - 1, now - RENAME_WINDOW_MS], now)).toBe(0);
  });

  it("counts only the latest two when there are more", () => {
    const history = [now - 9 * 60_000, now - 5 * 60_000, now - 2 * 60_000];
    expect(renameWait(history, now)).toBe(RENAME_WINDOW_MS - 5 * 60_000);
  });
});

describe("the reasons list", () => {
  it("adds a reason with a stable select value", () => {
    const result = addReason([], "Billing & payments", "Refunds, invoices");
    expect(result).toEqual({ ok: true, reasons: [{ id: "billing-payments", label: "Billing & payments", description: "Refunds, invoices" }] });
  });

  it("keeps select values unique", () => {
    expect(reasonId("Report", ["report"])).toBe("report-2");
    expect(reasonId("Report", ["report", "report-2"])).toBe("report-3");
    expect(reasonId("!!!", [])).toBe("reason");
  });

  it("refuses empty, duplicate (any case) and the 26th", () => {
    expect(addReason([], "   ")).toEqual({ ok: false, error: "empty" });
    const one = [{ id: "bug", label: "Bug", description: null }];
    expect(addReason(one, " bug ")).toEqual({ ok: false, error: "duplicate" });
    const full = Array.from({ length: MAX_REASONS }, (_, i) => ({ id: `r${i}`, label: `Reason ${i}`, description: null }));
    expect(addReason(full, "One more")).toEqual({ ok: false, error: "limit" });
  });

  it("removes by label (any case) or by id, and says when there is none", () => {
    const reasons = [
      { id: "bug", label: "Bug", description: null },
      { id: "other", label: "Other", description: null }
    ];
    expect(removeReason(reasons, "BUG")).toEqual({ ok: true, reasons: [reasons[1]] });
    expect(removeReason(reasons, "other")).toEqual({ ok: true, reasons: [reasons[0]] });
    expect(removeReason(reasons, "Nope")).toEqual({ ok: false, error: "notFound" });
  });
});

describe("close reasons", () => {
  it("keeps one bounded line, or nothing", () => {
    expect(cleanCloseReason(null)).toBeNull();
    expect(cleanCloseReason("   ")).toBeNull();
    expect(cleanCloseReason("Solved\n\nthanks")).toBe("Solved thanks");
    expect(cleanCloseReason("x".repeat(1000))!.length).toBe(300);
  });
});
