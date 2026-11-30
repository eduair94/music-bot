/**
 * /assistant: the site assistant as a page (the floating bubble is hidden
 * here, so only this chat runs). Static: the panel reads the session from
 * /api/assistant/status in the browser.
 */

import AssistantPanel from "@/components/assistant/AssistantPanel";
import { strings } from "@/components/assistant/strings";
import { WidgetBoundary } from "@/components/assistant/WidgetBoundary";
import { Metadata } from "next";
import Link from "next/link";
import { social } from "@/lib/seo";

const description =
  "Ask the Bypass assistant how to add the bot, what a command does or what Premium includes. Signed in with Discord, it can run the player on your servers.";

export const metadata: Metadata = {
  title: "AI assistant",
  description,
  alternates: { canonical: "/assistant" },
  ...social({ title: "Bypass AI assistant", description, url: "/assistant" }),
};

/** What the page shows if the chat itself fails: the offline line, never the site's error screen. */
function Unavailable() {
  return (
    <div role="status" className="rounded-xl border border-line bg-panel px-5 py-6">
      <p className="text-[15px] leading-relaxed text-dune">{strings.offline}</p>
      <Link prefetch={false} href="/commands" className="mt-2 inline-block text-sm text-amber underline underline-offset-2 hover:text-amber-hot">
        {strings.offlineLink}
      </Link>
    </div>
  );
}

export default function AssistantPage() {
  return (
    <div className="pt-18">
      <section className="py-10 lg:py-16">
        <div className="shell">
          <div className="max-w-3xl">
            <h1 className="font-display text-4xl font-bold tracking-tight text-balance md:text-5xl">{strings.pageTitle}</h1>
            <p className="mt-3 max-w-[60ch] text-dune">{strings.pageLede}</p>
            <div className="mt-8">
              <WidgetBoundary fallback={<Unavailable />}>
                <AssistantPanel mode="page" />
              </WidgetBoundary>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
