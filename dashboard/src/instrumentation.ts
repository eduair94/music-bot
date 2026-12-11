/** Runs once when the Next.js server starts. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NODE_ENV !== "production") return;
  const { purgeEdgeCacheOnBoot } = await import("@/lib/cdn-purge");
  purgeEdgeCacheOnBoot();
}

/**
 * Every error thrown while rendering a page or running a route handler
 * (Next.js 15 hook): reported to Sentry, production only. A 404 or redirect
 * is not an error and never reaches this hook.
 */
export async function onRequestError(
  error: unknown,
  request: { path: string; method: string },
  context: { routerKind?: string; routePath?: string; routeType?: string }
): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NODE_ENV !== "production") return;
  const { reportServerError } = await import("@/lib/sentry-server");
  await reportServerError(error, { path: request.path, method: request.method, ...context });
}
