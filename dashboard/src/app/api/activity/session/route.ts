import { activityConfig } from "@/lib/activity/config";
import { exchangeCode } from "@/lib/activity/discord";
import { errorResponse, fail, json } from "@/lib/activity/http";
import { type ActivityUser, signSession } from "@/lib/activity/tokens";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/activity/session { code } — the Activity's sign-in. Exchanges the
 * OAuth code from the Embedded App SDK's `authorize` (scope identify) with the
 * app's secret and answers { token, accessToken, user }: `accessToken` goes to
 * the SDK's `authenticate`, `token` signs the player's next requests.
 *
 * Dev mode only (never in production): { dev: { slot } } signs in a pretend
 * player "dev-<slot>", so the games run in a plain browser.
 */
export async function POST(request: Request) {
  const config = activityConfig();
  const body = (await request.json().catch(() => null)) as { code?: unknown; dev?: { slot?: unknown } } | null;
  const now = Date.now();
  try {
    if (config.devMode && body?.dev) {
      const slot = Number(body.dev.slot);
      if (!Number.isInteger(slot) || slot < 1 || slot > 999) return fail("bad_request", 400);
      const user: ActivityUser = { id: `dev-${slot}`, name: `Player ${slot}`, avatar: null };
      return json({ token: signSession(user, config.secret, now), accessToken: null, user });
    }
    if (typeof body?.code !== "string" || !/^[\w-]{10,100}$/.test(body.code)) return fail("bad_request", 400);
    if (!config.clientId || !config.clientSecret || !config.secret) return fail("not_configured", 503);
    const { accessToken, user } = await exchangeCode(body.code, config);
    return json({ token: signSession(user, config.secret, now), accessToken, user });
  } catch (error) {
    return errorResponse(error);
  }
}
