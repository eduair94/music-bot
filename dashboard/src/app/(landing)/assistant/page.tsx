/**
 * /assistant: the site assistant as a page (the floating bubble is hidden
 * here, so only this chat runs). Static: the panel reads the session from
 * /api/assistant/status in the browser.
 */

import AssistantPanel from "@/components/assistant/AssistantPanel";
import { strings } from "@/components/assistant/strings";
import { Metadata } from "next";

const description =
  "Ask the Bypass assistant how to add the bot, what each command does or what Premium includes. Signed in with Discord, it can also run the player on your servers.";

export const metadata: Metadata = {
  title: "AI assistant",
  description,
  alternates: { canonical: "/assistant" },
  openGraph: { title: "Bypass AI assistant", description, url: "/assistant" },
};

export default function AssistantPage() {
  return (
    <div className="pt-18">
      <section className="py-10 lg:py-16">
        <div className="shell">
          <div className="max-w-3xl">
            <h1 className="font-display text-4xl font-bold tracking-tight text-balance md:text-5xl">{strings.pageTitle}</h1>
            <p className="mt-3 max-w-[60ch] text-dune">{strings.pageLede}</p>
            <div className="mt-8">
              <AssistantPanel mode="page" />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
