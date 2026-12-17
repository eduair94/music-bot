import { ButtonStyle, type RepliableInteraction } from "discord.js";
import { mention } from "../../../structs/commandRegistry";
import { i18n } from "../../../utils/i18n";
import { itemDef } from "../data/items";
import { type IMarketListing, type ListingStatus, MarketListing } from "../models/Market";
import { readAccount } from "./accounts";
import { runTx } from "./ledger";
import { mongoLedger } from "./ledgerStore";
import {
  LISTING_FEE_RATE,
  LISTING_TTL_MS,
  listingFee,
  listingRefusal,
  type ListingRefusal,
  MAX_ACTIVE_LISTINGS,
  priceBounds,
  SALE_TAX_RATE,
  saleProceeds
} from "./marketLogic";
import { newId } from "./rng";
import { begin } from "./session";
import { ACCENT, button, card, coins, itemLabel, num, relTime, respond, tell, WIN, withButtons } from "./ui";

/**
 * The market: players sell items to players on every server. Each move is a
 * ledger transaction keyed by the listing (escrow on listing, the sale, the
 * return on cancel or expiry) and a status change claimed first, so two
 * buyers never get the same listing and a restart never loses items.
 */

type Listing = IMarketListing;
const PURGE_MS = 7 * 86_400_000;
export const PAGE_SIZE = 5;
const OPEN_STATES: ListingStatus[] = ["escrow", "open"];

const escrowTx = (l: Listing) =>
  runTx(mongoLedger, `mkt:${l._id}:escrow`, "market-escrow", [{ userId: l.sellerId, wallet: -l.fee, items: { [l.itemId]: -l.quantity } }]);

const saleTx = (l: Listing) =>
  runTx(mongoLedger, `mkt:${l._id}:buy:${l.buyId}`, "market-sale", [
    { userId: l.buyerId!, wallet: -l.total, items: { [l.itemId]: l.quantity }, inc: { "stats.marketBought": l.quantity } },
    { userId: l.sellerId, wallet: saleProceeds(l.total), inc: { "stats.marketSold": l.quantity } }
  ]);

const returnTx = (l: Listing) => runTx(mongoLedger, `mkt:${l._id}:return`, "market-return", [{ userId: l.sellerId, items: { [l.itemId]: l.quantity } }]);

async function setStatus(id: string, filter: Record<string, unknown>, set: Partial<Listing>): Promise<boolean> {
  const res = await MarketListing.updateOne({ _id: id, ...filter }, { $set: set }).exec();
  return res.modifiedCount === 1;
}

const purgeAt = () => new Date(Date.now() + PURGE_MS);

export type CreateResult = { ok: true; listing: Listing } | { ok: false; reason: ListingRefusal | "busy" };

export async function createListing(sellerId: string, guildId: string | null, itemId: string, quantity: number, unitPrice: number, nowMs = Date.now()): Promise<CreateResult> {
  const account = await readAccount(sellerId);
  const active = await MarketListing.countDocuments({ sellerId, status: { $in: OPEN_STATES } }).exec();
  const refusal = listingRefusal({ itemId, quantity, unitPrice, owned: account?.items[itemId] ?? 0, wallet: account?.wallet ?? 0, active });
  if (refusal) return { ok: false, reason: refusal };
  const total = unitPrice * quantity;
  const listing: Listing = {
    _id: newId(),
    sellerId,
    guildId,
    itemId,
    quantity,
    unitPrice,
    total,
    fee: listingFee(total),
    status: "escrow",
    buyerId: null,
    buyId: null,
    settled: false,
    expiresAt: new Date(nowMs + LISTING_TTL_MS),
    purgeAt: null
  };
  await MarketListing.create(listing);
  const held = await escrowTx(listing);
  if (!held.ok) {
    // Sold or spent between the check and the escrow.
    await setStatus(listing._id, { status: "escrow" }, { status: "failed", purgeAt: purgeAt() });
    return { ok: false, reason: "notEnoughItems" };
  }
  await setStatus(listing._id, { status: "escrow" }, { status: "open", settled: true });
  return { ok: true, listing: { ...listing, status: "open", settled: true } };
}

export type BuyResult = { ok: true; listing: Listing } | { ok: false; reason: "gone" | "own" | "funds"; listing?: Listing };

export async function buyListing(id: string, buyerId: string, nowMs = Date.now()): Promise<BuyResult> {
  const listing = await MarketListing.findById(id).lean<Listing>().exec();
  if (!listing || listing.status !== "open" || listing.expiresAt.getTime() <= nowMs) return { ok: false, reason: "gone" };
  if (listing.sellerId === buyerId) return { ok: false, reason: "own" };
  const buyer = await readAccount(buyerId);
  if ((buyer?.wallet ?? 0) < listing.total) return { ok: false, reason: "funds", listing };
  const buyId = newId();
  const claimed = await setStatus(id, { status: "open", expiresAt: { $gt: new Date(nowMs) } }, { status: "sold", buyerId, buyId, settled: false });
  if (!claimed) return { ok: false, reason: "gone" };
  return settleSale({ ...listing, status: "sold", buyerId, buyId, settled: false });
}

async function settleSale(listing: Listing): Promise<BuyResult> {
  const paid = await saleTx(listing);
  if (!paid.ok) {
    await setStatus(listing._id, { status: "sold", buyId: listing.buyId }, { status: "open", buyerId: null, buyId: null, settled: true });
    return { ok: false, reason: "funds", listing };
  }
  await setStatus(listing._id, { status: "sold", buyId: listing.buyId }, { settled: true, purgeAt: purgeAt() });
  return { ok: true, listing: { ...listing, settled: true } };
}

/** Cancel (the seller) or expire (the sweep): the items go back; the listing fee does not. */
export async function closeListing(id: string, sellerId: string | null, nowMs = Date.now()): Promise<{ ok: boolean; listing: Listing | null }> {
  const listing = await MarketListing.findById(id).lean<Listing>().exec();
  if (!listing || (sellerId !== null && listing.sellerId !== sellerId)) return { ok: false, listing };
  const status: ListingStatus = sellerId === null || listing.expiresAt.getTime() <= nowMs ? "expired" : "cancelled";
  if (!(await setStatus(id, { status: "open" }, { status, settled: false }))) return { ok: false, listing };
  await returnTx(listing);
  await setStatus(id, { status }, { settled: true, purgeAt: purgeAt() });
  return { ok: true, listing: { ...listing, status, settled: true } };
}

/** Recovery sweep (primary): finish escrows, sales and returns a restart cut; expire old listings. */
export async function recoverMarket(nowMs = Date.now(), staleMs = 60_000): Promise<void> {
  const stale = new Date(nowMs - staleMs);
  for (const l of await MarketListing.find({ status: "escrow", updatedAt: { $lt: stale } }).limit(50).lean<Listing[]>().exec()) {
    const held = await escrowTx(l);
    await setStatus(l._id, { status: "escrow" }, held.ok ? { status: "open", settled: true } : { status: "failed", purgeAt: purgeAt() });
  }
  for (const l of await MarketListing.find({ status: "sold", settled: false, updatedAt: { $lt: stale } }).limit(50).lean<Listing[]>().exec()) await settleSale(l);
  for (const l of await MarketListing.find({ status: { $in: ["cancelled", "expired"] }, settled: false, updatedAt: { $lt: stale } }).limit(50).lean<Listing[]>().exec()) {
    await returnTx(l);
    await setStatus(l._id, { status: l.status }, { settled: true, purgeAt: purgeAt() });
  }
  for (const l of await MarketListing.find({ status: "open", expiresAt: { $lt: new Date(nowMs) } }).limit(50).lean<Listing[]>().exec()) await closeListing(l._id, null, nowMs);
}

// ------------------------------------------------------------------ views

export async function openListings(itemId: string | null, page: number, nowMs = Date.now()): Promise<{ rows: Listing[]; more: boolean }> {
  const rows = await MarketListing.find({ status: "open", expiresAt: { $gt: new Date(nowMs) }, ...(itemId ? { itemId } : {}) })
    .sort({ unitPrice: 1, createdAt: 1 })
    .skip(page * PAGE_SIZE)
    .limit(PAGE_SIZE + 1)
    .lean<Listing[]>()
    .exec();
  return { rows: rows.slice(0, PAGE_SIZE), more: rows.length > PAGE_SIZE };
}

function listingLine(l: Listing, index: number): string {
  const each = l.quantity > 1 ? ` · ${i18n.__mf("economy.market.each", { coins: coins(l.unitPrice) })}` : "";
  return `**${index}.** ${itemLabel(l.itemId, l.quantity)} · ${coins(l.total)}${each}\n-# ${i18n.__mf("economy.market.by", { user: `<@${l.sellerId}>`, time: relTime(new Date(l.expiresAt).getTime()) })}`;
}

export async function renderMarket(itemId: string | null, page: number) {
  const { rows, more } = await openListings(itemId, page);
  const title = `🏪 ${i18n.__("economy.market.title")}${itemId ? ` · ${itemLabel(itemId)}` : ""}`;
  const body = rows.length ? rows.map((l, i) => listingLine(l, page * PAGE_SIZE + i + 1)).join("\n") : i18n.__mf("economy.market.empty", { command: mention("eco", "list") });
  const footer = `-# ${i18n.__mf("economy.market.footer", { list: mention("eco", "list"), mine: mention("eco", "listings"), fee: Math.round(LISTING_FEE_RATE * 100), tax: Math.round(SALE_TAX_RATE * 100) })}`;
  const container = card(ACCENT, title, body, footer);
  const buys = rows.map((l, i) => button(`economy:mbuy:${l._id}`, i18n.__mf("economy.market.buy", { n: page * PAGE_SIZE + i + 1, coins: num(l.total) }), ButtonStyle.Success, "🛒"));
  const key = itemId ?? "*";
  const pager = [
    button(`economy:mpage:${page - 1}:${key}`, i18n.__("economy.market.prev"), ButtonStyle.Secondary, "◀️", page <= 0),
    button(`economy:mpage:${page + 1}:${key}`, i18n.__("economy.market.next"), ButtonStyle.Secondary, "▶️", !more)
  ];
  if (buys.length) container.addActionRowComponents((row) => row.setComponents(buys));
  if (page > 0 || more) container.addActionRowComponents((row) => row.setComponents(pager));
  return container;
}

export async function renderMyListings(userId: string) {
  const open = await MarketListing.find({ sellerId: userId, status: { $in: OPEN_STATES } }).sort({ createdAt: -1 }).limit(MAX_ACTIVE_LISTINGS).lean<Listing[]>().exec();
  const sold = await MarketListing.find({ sellerId: userId, status: "sold", settled: true }).sort({ updatedAt: -1 }).limit(5).lean<Listing[]>().exec();
  const openText = open.length
    ? open.map((l, i) => listingLine(l, i + 1)).join("\n")
    : i18n.__mf("economy.market.noneOpen", { command: mention("eco", "list") });
  const soldText = sold.length
    ? sold
        .map((l) => `✅ ${itemLabel(l.itemId, l.quantity)} · +${coins(saleProceeds(l.total))} · ${l.buyerId ? `<@${l.buyerId}>` : ""} ${relTime(new Date(l.updatedAt ?? Date.now()).getTime())}`)
        .join("\n")
    : null;
  const container = card(
    ACCENT,
    `🏷️ ${i18n.__("economy.market.mineTitle")}`,
    `**${i18n.__mf("economy.market.openCount", { count: open.length, max: MAX_ACTIVE_LISTINGS })}**\n${openText}`,
    soldText ? `**${i18n.__("economy.market.recentSales")}**\n${soldText}` : null
  );
  const cancels = open
    .filter((l) => l.status === "open")
    .map((l) => button(`economy:mcancel:${l._id}`, i18n.__mf("economy.market.cancel", { n: open.indexOf(l) + 1 }), ButtonStyle.Danger));
  return withButtons(container, cancels);
}

export function listingRefusalText(reason: ListingRefusal | "busy", itemId: string): string {
  const bounds = priceBounds(itemId);
  return `🏷️ ${i18n.__mf(`economy.market.refused.${reason}`, {
    item: itemDef(itemId) ? itemLabel(itemId) : itemId,
    min: coins(bounds?.min ?? 0),
    max: coins(bounds?.max ?? 0),
    limit: MAX_ACTIVE_LISTINGS
  })}`;
}

// ---------------------------------------------------------------- runners

export async function runMarket(interaction: RepliableInteraction, itemId: string | null, page = 0, update = false): Promise<unknown> {
  const session = await begin(interaction);
  if (!session) return;
  return respond(interaction, await renderMarket(itemId, Math.max(0, page)), { update, notes: session.notes });
}

export async function runList(interaction: RepliableInteraction, itemId: string, quantity: number, unitPrice: number): Promise<unknown> {
  const session = await begin(interaction);
  if (!session) return;
  const result = await createListing(interaction.user.id, interaction.guildId, itemId, quantity, unitPrice);
  if (!result.ok) return tell(interaction, listingRefusalText(result.reason, itemId));
  const l = result.listing;
  return respond(
    interaction,
    card(
      WIN,
      `🏷️ ${i18n.__("economy.market.listedTitle")}`,
      i18n.__mf("economy.market.listed", { item: `**${itemLabel(l.itemId, l.quantity)}**`, coins: coins(l.total) }),
      `-# ${i18n.__mf("economy.market.listedFees", { fee: coins(l.fee), proceeds: coins(saleProceeds(l.total)), time: relTime(new Date(l.expiresAt).getTime()) })}`
    ),
    { notes: session.notes }
  );
}

export async function runListings(interaction: RepliableInteraction, update = false): Promise<unknown> {
  const session = await begin(interaction);
  if (!session) return;
  return respond(interaction, await renderMyListings(interaction.user.id), { update, ephemeral: !update, notes: session.notes });
}

export async function runMarketBuy(interaction: RepliableInteraction, id: string): Promise<unknown> {
  const session = await begin(interaction);
  if (!session) return;
  const result = await buyListing(id, interaction.user.id);
  if (!result.ok) {
    if (result.reason === "funds" && result.listing) {
      return tell(interaction, `🪙 ${i18n.__mf("economy.market.funds", { coins: coins(result.listing.total), wallet: coins(session.account.wallet) })}`);
    }
    return tell(interaction, `🏪 ${i18n.__(`economy.market.${result.reason}`)}`);
  }
  const l = result.listing;
  return respond(
    interaction,
    card(WIN, `🛒 ${i18n.__("economy.market.boughtTitle")}`, i18n.__mf("economy.market.bought", { item: `**${itemLabel(l.itemId, l.quantity)}**`, coins: coins(l.total), user: `<@${l.sellerId}>` })),
    { ephemeral: true }
  );
}

export async function runMarketCancel(interaction: RepliableInteraction, id: string): Promise<unknown> {
  const result = await closeListing(id, interaction.user.id);
  if (!result.ok) return tell(interaction, `🏷️ ${i18n.__("economy.market.cannotCancel")}`);
  await tell(interaction, `🏷️ ${i18n.__mf("economy.market.cancelled", { item: itemLabel(result.listing!.itemId, result.listing!.quantity) })}`);
}
