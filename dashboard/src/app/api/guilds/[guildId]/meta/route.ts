import { basePermissions, canView, type RawChannel } from "@/lib/channel-permissions";
import { fetchGuildChannels, fetchGuildRoles } from "@/lib/discord";
import { getGuildAccess } from "@/lib/guild-access";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ guildId: string }>;
}

const TEXT_TYPES = new Set([0, 5]); // text, announcement
const VOICE_TYPES = new Set([2, 13]); // voice, stage
const CATEGORY = 4;

/** Roles and channels for pickers. Admins see every channel; other members only the ones they can see. */
export async function GET(_request: Request, { params }: RouteContext) {
  const { guildId } = await params;
  const { access, response } = await getGuildAccess(guildId);
  if (!access) return response;

  let roles;
  let channels: RawChannel[];
  try {
    [roles, channels] = await Promise.all([fetchGuildRoles(guildId), fetchGuildChannels(guildId) as Promise<unknown> as Promise<RawChannel[]>]);
  } catch (error) {
    console.warn("[meta] Discord lookup failed:", (error as Error)?.message ?? error);
    return NextResponse.json({ error: "Could not load roles and channels from Discord" }, { status: 502 });
  }

  const memberRoles = new Set(access.roleIds);
  const base = basePermissions(roles, memberRoles, guildId);
  const visible = (c: RawChannel) => access.isAdmin || canView(c, base, guildId, memberRoles, access.userId);

  const categories = new Map(channels.filter((c) => c.type === CATEGORY).map((c) => [c.id, c]));
  const order = (c: RawChannel) => [categories.get(c.parent_id ?? "")?.position ?? -1, c.position] as const;
  const byPosition = (a: RawChannel, b: RawChannel) => {
    const [ca, pa] = order(a);
    const [cb, pb] = order(b);
    return ca - cb || pa - pb;
  };

  return NextResponse.json({
    roles: [...roles]
      .sort((a, b) => b.position - a.position)
      .map((r) => ({ id: r.id, name: r.name, color: r.color, position: r.position, managed: r.managed, mentionable: Boolean((r as { mentionable?: boolean }).mentionable) })),
    voiceChannels: channels
      .filter((c) => VOICE_TYPES.has(c.type) && visible(c))
      .sort(byPosition)
      .map((c) => {
        const parentName = c.parent_id ? categories.get(c.parent_id)?.name : undefined;
        return parentName ? { id: c.id, name: c.name, parentName } : { id: c.id, name: c.name };
      }),
    textChannels: channels
      .filter((c) => TEXT_TYPES.has(c.type) && visible(c))
      .sort(byPosition)
      .map((c) => ({ id: c.id, name: c.name }))
  });
}
