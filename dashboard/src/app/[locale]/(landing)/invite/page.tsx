/**
 * Bot Invite Page
 *
 * Logs the click (source attribution, see shared/growth.ts) and redirects to
 * the Discord OAuth2 authorization URL.
 *
 * Rendered per request on purpose: the client id comes from the container's
 * runtime env (docker `env_file`), which is NOT present during `docker build`.
 * A static prerender would bake `client_id=undefined` into the redirect.
 *
 * Query: `ref` (source code, e.g. `site-hero`, `topgg`, `u-<discord id>`),
 * `utm_source` / `utm_medium` / `utm_campaign`, `bot=2..4` (a fleet instance).
 */

import { randomUUID } from "crypto";
import { redirect } from "next/navigation";
import { inviteUrl } from "../../../../../../shared/fleet";
import { siteInviteUrl } from "../../../../../../shared/links";
import { buildInviteClick, requestedInstance } from "@/lib/invite-click";
import { humanInviteRequest, recordClick } from "@/lib/invite-record";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

async function logInvite(searchParams: SearchParams, instance: number): Promise<void> {
  try {
    const req = await humanInviteRequest(searchParams);
    if (!req) return;
    await recordClick(buildInviteClick(req, randomUUID(), Date.now(), instance));
  } catch (error) {
    // Logging is best effort: the visitor always gets their redirect.
    console.warn("[invite] click logging failed:", (error as Error)?.message ?? error);
  }
}

export default async function InvitePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams.catch(() => ({}) as SearchParams);

  // `?bot=2..4`: invite that fleet instance when its application exists.
  const wanted = requestedInstance(params);
  const fleetTarget = wanted > 1 ? inviteUrl(wanted) : null;
  const instance = fleetTarget ? wanted : 1;

  await logInvite(params, instance);

  if (fleetTarget) redirect(fleetTarget);

  const clientId =
    process.env.DISCORD_BOT_CLIENT_ID ||
    process.env.NEXT_PUBLIC_DISCORD_BOT_CLIENT_ID ||
    process.env.AUTH_DISCORD_ID;

  if (!clientId) {
    console.error(
      "[invite] No Discord client id in env (DISCORD_BOT_CLIENT_ID / NEXT_PUBLIC_DISCORD_BOT_CLIENT_ID / AUTH_DISCORD_ID); sending visitor to the support server instead."
    );
    redirect("/support");
  }

  redirect(siteInviteUrl(clientId));
}
