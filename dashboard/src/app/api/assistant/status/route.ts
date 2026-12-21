import { auth } from "@/auth";
import { assistantRuntime } from "@/lib/assistant/server-deps";
import { NextResponse } from "next/server";
import { currentClaudeModel } from "../../../../../../shared/ai/claudeModels";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/assistant/status — whether the chat bubble should show, and whether the visitor is signed in. */
export async function GET() {
  const { config, credits } = assistantRuntime();
  const session = await auth();
  return NextResponse.json(
    { enabled: config.enabled && credits.configured, signedIn: Boolean(session?.user?.discordId), model: currentClaudeModel(config.model) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
