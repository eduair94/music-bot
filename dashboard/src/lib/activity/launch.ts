/**
 * How a request reaches the games Activity. Discord opens an Activity at the
 * root of `<application id>.discordsays.com`, which its proxy maps to the
 * Developer Portal's root URL mapping (`/` → bypassmusicbot.com), adding the
 * launch parameters the Embedded App SDK reads (frame_id, instance_id,
 * platform…). So `/` with those parameters is the Activity, served from
 * /activity by a middleware rewrite; every other path (/_next, /api/activity,
 * fonts) maps one to one. Edge-safe: the middleware imports this.
 */
export const ACTIVITY_PATH = "/activity";

/** Whether a request is Discord launching the Activity (the iframe's first document). */
export function isActivityLaunch(pathname: string, search: URLSearchParams): boolean {
  return pathname === "/" && Boolean(search.get("frame_id")) && Boolean(search.get("instance_id"));
}
