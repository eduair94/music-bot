import { auth } from "@/auth";
import { assistantRuntime } from "@/lib/assistant/server-deps";
import { userHash } from "@/lib/assistant/telemetry";
import { NextResponse } from "next/server";
import { currentClaudeModel } from "../../../../../../shared/ai/claudeModels";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/assistant/status — whether the chat bubble should show, and whether
 * the visitor is signed in. `account` is a keyed hash of the Discord id: the
 * browser files the account's chats under it (components/assistant/chatStorage.ts).
 */
export async function GET() {
  const { config, credits, secret } = assistantRuntime();
  const session = await auth();
  const discordId = session?.user?.discordId;
  return NextResponse.json(
    {
      enabled: config.enabled && credits.configured,
      signedIn: Boolean(discordId),
      ...(discordId && secret ? { account: userHash(discordId, secret) } : {}),
      model: currentClaudeModel(config.model),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
