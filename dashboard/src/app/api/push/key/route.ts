import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** VAPID public key for PushManager.subscribe (null = push not configured on the server). */
export async function GET() {
  return NextResponse.json({ publicKey: process.env.VAPID_PUBLIC_KEY?.trim() || null });
}
