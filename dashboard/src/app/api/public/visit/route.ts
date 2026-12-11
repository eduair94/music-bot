/**
 * POST /api/public/visit — the first-party page-view beacon
 * (lib/analytics/visit.ts). Body: the VisitPayload as text/plain JSON.
 * Always answers 204 so a bad or filtered beacon tells the sender nothing.
 */
import { isNonHumanRequest } from "@/lib/invite-click";
import { parseVisit, recordVisit } from "@/lib/visit-record";
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const MAX_BODY = 1024;

export async function POST(request: NextRequest) {
  const done = new NextResponse(null, { status: 204 });
  const headers = Object.fromEntries(request.headers.entries());
  if (isNonHumanRequest(headers)) return done;
  // Beacons come from our own pages only.
  const site = (request.headers.get("sec-fetch-site") ?? "").toLowerCase();
  if (site && site !== "same-origin") return done;
  const text = await request.text();
  if (text.length > MAX_BODY) return done;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return done;
  }
  const visit = parseVisit(raw);
  if (visit) await recordVisit(visit);
  return done;
}
