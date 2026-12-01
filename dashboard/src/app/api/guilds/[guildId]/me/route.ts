import { aloneWithAnyInstance, checkGroup, getGuildAccess } from "@/lib/guild-access";
import { NextResponse } from "next/server";
import { GROUPS, describeDenial, type Group } from "../../../../../../../shared/permissions";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ guildId: string }>;
}

/** Who I am in this server and what each action group lets me do. */
export async function GET(_request: Request, { params }: RouteContext) {
  const { guildId } = await params;
  const { access, response } = await getGuildAccess(guildId);
  if (!access) return response;

  // "Alone with the bot counts as DJ": the member is the only listener of
  // any Bypass instance (channel and listener count from its playback state).
  const aloneWithBot = await aloneWithAnyInstance(access);

  const groups = {} as Record<Group, { ok: boolean; reason?: string; code?: string }>;
  for (const group of GROUPS) {
    const result = checkGroup(access, group, { aloneWithBot });
    // `code` lets the dashboard word the reason in the page's language; `reason` stays for older clients.
    groups[group] = result.ok ? { ok: true } : { ok: false, reason: describeDenial(result), code: result.reason };
  }

  return NextResponse.json({
    userId: access.userId,
    username: access.username,
    avatar: access.avatar,
    isAdmin: access.isAdmin,
    voiceChannelId: access.voiceChannelId,
    groups
  });
}
