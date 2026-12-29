/**
 * GET /api/public/updates: the latest improvements, newest first, no auth,
 * CORS open. The bot reads it to post new ones in the official server.
 */

import { UPDATES } from "@/data/updates";
import { NextResponse } from "next/server";

export const dynamic = "force-static";

const LATEST = 50;

export function GET() {
  return NextResponse.json(
    { updates: UPDATES.slice(0, LATEST) },
    { headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=60, s-maxage=60" } },
  );
}
