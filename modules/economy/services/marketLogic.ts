import { itemDef } from "../data/items";

/**
 * Pure rules of the cross-server market: fees (a coin sink), price bounds
 * (so the market cannot move coins between accounts at any price), limits
 * and expiry.
 */

/** Paid when listing, not returned: keeps the market free of spam listings. */
export const LISTING_FEE_RATE = 0.02;
/** Taken from the seller's proceeds when an item sells. */
export const SALE_TAX_RATE = 0.05;
export const LISTING_TTL_MS = 72 * 3_600_000;
export const MAX_ACTIVE_LISTINGS = 10;
export const MAX_LISTING_QUANTITY = 1_000;
/** Unit price bounds, as multiples of the item's shop value. */
export const MIN_PRICE_FACTOR = 0.5;
export const MAX_PRICE_FACTOR = 25;

export function listingFee(total: number): number {
  return Math.max(1, Math.ceil(total * LISTING_FEE_RATE));
}

export function saleTax(total: number): number {
  return Math.ceil(total * SALE_TAX_RATE);
}

/** What the seller receives for a sale of `total`. */
export function saleProceeds(total: number): number {
  return Math.max(0, total - saleTax(total));
}

export function priceBounds(itemId: string): { min: number; max: number } | null {
  const item = itemDef(itemId);
  if (!item || item.value <= 0) return null;
  return {
    min: Math.max(1, Math.floor(item.value * MIN_PRICE_FACTOR)),
    max: Math.max(1, Math.ceil(item.value * MAX_PRICE_FACTOR))
  };
}

export type ListingRefusal = "unknownItem" | "notTradable" | "quantity" | "notEnoughItems" | "priceLow" | "priceHigh" | "fee" | "tooMany";

export interface ListingRequest {
  itemId: string;
  quantity: number;
  unitPrice: number;
  /** How many the seller holds. */
  owned: number;
  wallet: number;
  /** Their open listings now. */
  active: number;
}

export function listingRefusal(request: ListingRequest): ListingRefusal | null {
  const item = itemDef(request.itemId);
  if (!item) return "unknownItem";
  const bounds = priceBounds(request.itemId);
  if (!bounds) return "notTradable";
  if (!Number.isInteger(request.quantity) || request.quantity < 1 || request.quantity > MAX_LISTING_QUANTITY) return "quantity";
  if (request.owned < request.quantity) return "notEnoughItems";
  if (request.unitPrice < bounds.min) return "priceLow";
  if (request.unitPrice > bounds.max) return "priceHigh";
  if (request.active >= MAX_ACTIVE_LISTINGS) return "tooMany";
  if (request.wallet < listingFee(request.unitPrice * request.quantity)) return "fee";
  return null;
}
