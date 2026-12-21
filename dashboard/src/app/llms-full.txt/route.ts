import { llmsFullText } from "@/lib/llms-txt";

/** Built once at `next build` from the site's data (lib/llms-txt.ts); a deploy refreshes it. */
export const dynamic = "force-static";

export function GET(): Response {
  return new Response(llmsFullText(), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
