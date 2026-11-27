import { isSameOrigin } from "@/lib/admin/guards";
import { fetchGuildChannels, fetchGuildRoles } from "@/lib/discord";
import { checkGroup, getGuildAccess, requireGroup } from "@/lib/guild-access";
import { followArtist, getFeed, listFollows, lookupArtist, unfollowArtist, updateFeed } from "@/lib/releases";
import { parseFeedPatch } from "@/lib/releases-input";
import { NextResponse } from "next/server";
import { LIMITS } from "../../../../../../../shared/releases";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ guildId: string }>;
}

const TEXT_TYPES = new Set([0, 5]); // text, announcement

/** The server's release feed (any member may look; changes need the settings rule). */
export async function GET(_request: Request, { params }: RouteContext) {
  const { guildId } = await params;
  const { access, response } = await getGuildAccess(guildId);
  if (!access) return response;
  const [feed, follows] = await Promise.all([getFeed(guildId), listFollows({ type: "guild", id: guildId })]);
  return NextResponse.json({ feed, follows, canEdit: checkGroup(access, "settings").ok, limit: LIMITS.serverArtists });
}

/** `{ channelId?, roleId?, enabled?, follow?, unfollow? }` (settings rule). */
export async function PUT(request: Request, { params }: RouteContext) {
  if (!isSameOrigin(request.headers, request.headers.get("host"))) {
    return NextResponse.json({ error: "Cross-origin request rejected" }, { status: 403 });
  }
  const { guildId } = await params;
  const { access, response } = await getGuildAccess(guildId);
  if (!access) return response;
  const denied = requireGroup(access, "settings");
  if (denied) return denied;

  let raw: unknown = null;
  try {
    raw = await request.json();
  } catch {
    raw = null;
  }
  const patch = parseFeedPatch(raw);
  if (!patch) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

  try {
    if (patch.channelId) {
      const channels = (await fetchGuildChannels(guildId)) as unknown as { id: string; type: number }[];
      if (!channels.some((c) => c.id === patch.channelId && TEXT_TYPES.has(c.type))) {
        return NextResponse.json({ error: "Pick a text channel from this server" }, { status: 400 });
      }
    }
    if (patch.roleId) {
      const roles = (await fetchGuildRoles(guildId)) as unknown as { id: string }[];
      if (patch.roleId === guildId || !roles.some((r) => r.id === patch.roleId)) {
        return NextResponse.json({ error: "Pick a role from this server (not @everyone)" }, { status: 400 });
      }
    }

    if (patch.follow) {
      const artist = await lookupArtist(patch.follow);
      if (!artist) return NextResponse.json({ error: "Artist not found on Spotify" }, { status: 404 });
      const status = await followArtist({ type: "guild", id: guildId }, artist, access.userId);
      if (status === "limit") return NextResponse.json({ error: "limit", limit: LIMITS.serverArtists }, { status: 409 });
    }
    if (patch.unfollow) await unfollowArtist({ type: "guild", id: guildId }, patch.unfollow);

    const feedPatch: Partial<{ channelId: string | null; roleId: string | null; enabled: boolean }> = {};
    if ("channelId" in patch) feedPatch.channelId = patch.channelId ?? null;
    if ("roleId" in patch) feedPatch.roleId = patch.roleId ?? null;
    if ("enabled" in patch) feedPatch.enabled = patch.enabled;
    // Choosing a channel turns the feed on unless the request says otherwise.
    if (patch.channelId && !("enabled" in patch)) feedPatch.enabled = true;
    const feed = Object.keys(feedPatch).length ? await updateFeed(guildId, feedPatch, access.userId) : await getFeed(guildId);

    return NextResponse.json({ feed, follows: await listFollows({ type: "guild", id: guildId }), canEdit: true, limit: LIMITS.serverArtists });
  } catch (error) {
    console.error("[releases] Feed update failed:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
