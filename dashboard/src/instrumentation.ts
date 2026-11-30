/** Runs once when the Next.js server starts. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NODE_ENV !== "production") return;
  const { purgeEdgeCacheOnBoot } = await import("@/lib/cdn-purge");
  purgeEdgeCacheOnBoot();
}
