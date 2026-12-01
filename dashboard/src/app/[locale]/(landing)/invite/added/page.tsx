/**
 * Where Discord sends someone after they add the bot from a listing's raw
 * OAuth link (`redirect_uri=<site>/invite/added&state=<listing ref>`).
 *
 * Logs an attribution click for exactly that guild (see shared/growth.ts),
 * then shows the next steps. `?error=access_denied` means they cancelled.
 * The OAuth `code` in the query is ignored, never exchanged.
 */

import CommandText from "@/components/landing/CommandText";
import SectionHeader from "@/components/landing/SectionHeader";
import { buildRedirectClick } from "@/lib/invite-click";
import { humanInviteRequest, recordClick } from "@/lib/invite-record";
import { DISCORD_INVITE } from "@/lib/site";
import { randomUUID } from "crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { FaDiscord } from "react-icons/fa";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Bypass added",
  robots: { index: false, follow: false },
};

type SearchParams = Record<string, string | string[] | undefined>;

async function logRedirect(searchParams: SearchParams): Promise<void> {
  try {
    const req = await humanInviteRequest(searchParams);
    if (!req) return;
    const click = buildRedirectClick(req, randomUUID(), Date.now());
    if (click) await recordClick(click);
  } catch (error) {
    console.warn("[invite] redirect click logging failed:", (error as Error)?.message ?? error);
  }
}

const primaryButton =
  "inline-flex h-13 items-center justify-center gap-3 rounded-lg bg-amber px-7 font-semibold text-coal transition-colors hover:bg-amber-hot";
const outlineButton =
  "inline-flex h-13 items-center justify-center rounded-lg border border-line-strong px-7 font-semibold text-cream transition-colors hover:border-amber/60";

const STEPS = [
  { title: "Join a voice channel", body: "Any voice or stage channel the bot can see." },
  { title: "Play something", body: "Type a song name or paste a link.", cmd: "/play" },
  { title: "Tune it for your server", body: "DJ role, volume limits, language and more.", cmd: "/settings" },
];

export default async function InviteAddedPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams.catch(() => ({}) as SearchParams);
  const cancelled = Boolean(params.error);
  if (!cancelled) await logRedirect(params);

  if (cancelled) {
    return (
      <div className="pt-18">
        <section className="py-16 lg:py-24" aria-labelledby="added-title">
          <div className="shell">
            <SectionHeader
              as="h1"
              id="added-title"
              title="Bypass was not added."
              lede="The authorization was cancelled, so nothing changed on your server. You need the Manage Server permission on the server you pick."
            />
            <div className="flex flex-col gap-3 sm:flex-row">
              <Link href="/invite?ref=site-cta" prefetch={false} className={primaryButton}>
                <FaDiscord className="h-5 w-5" aria-hidden="true" />
                Try again
              </Link>
              <Link prefetch={false} href="/install" className={outlineButton}>
                Setup guide
              </Link>
            </div>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="pt-18">
      <section className="py-16 lg:py-24" aria-labelledby="added-title">
        <div className="shell">
          <SectionHeader
            as="h1"
            id="added-title"
            title="Bypass is in your server."
            lede="Nothing else to set up. Here is how to start the first song."
          />
          <ol className="mt-2 grid gap-x-8 gap-y-8 lg:grid-cols-3" role="list">
            {STEPS.map((step, i) => (
              <li key={step.title} className="border-t border-line pt-5">
                <p className="font-mono text-sm text-dust tabular-nums" aria-hidden="true">
                  {String(i + 1).padStart(2, "0")}
                </p>
                <h2 className="mt-3 font-display text-xl font-semibold text-cream">{step.title}</h2>
                <p className="mt-2 text-dune leading-relaxed text-pretty">{step.body}</p>
                {step.cmd ? (
                  <p className="mt-3">
                    <CommandText>{step.cmd}</CommandText>
                  </p>
                ) : null}
              </li>
            ))}
          </ol>
          <div className="mt-12 flex flex-col gap-3 sm:flex-row">
            <Link prefetch={false} href="/commands" className={outlineButton}>
              Browse commands
            </Link>
            <a href={DISCORD_INVITE} className={outlineButton} rel="noopener">
              Support server
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}
