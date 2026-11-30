/**
 * Hub for the "alternative to X" pages in data/alternatives.ts.
 */

import SectionHeader from "@/components/landing/SectionHeader";
import { alternatives, bypassSummary } from "@/data/alternatives";
import type { Metadata } from "next";
import Link from "next/link";
import { FaDiscord } from "react-icons/fa";
import { social } from "@/lib/seo";

const description =
  "Replacements for Discord music bots that shut down or changed: Rythm, Groovy, FredBoat, Hydra, plus how Bypass compares with Jockie Music. Sources linked.";

export const metadata: Metadata = {
  title: "Discord music bot alternatives",
  description,
  alternates: { canonical: "/alternatives" },
  ...social({ title: "Discord music bot alternatives", description, url: "/alternatives" }),
};

export default function AlternativesPage() {
  return (
    <div className="pt-18">
      <section className="pt-16 pb-20 lg:pt-24 lg:pb-24" aria-labelledby="alternatives-title">
        <div className="shell">
          <SectionHeader
            as="h1"
            id="alternatives-title"
            title="Your music bot stopped? Start here."
            lede={`Several big Discord music bots shut down or dropped music. Each page says what happened, with sources, and how Bypass covers the same needs. ${bypassSummary}`}
          />

          <ul className="grid gap-x-8 md:grid-cols-2" role="list">
            {alternatives.map((alt) => (
              <li key={alt.slug} className="border-t border-line py-6">
                <p className="console-label">{alt.status}</p>
                <h2 className="mt-2 font-display text-2xl font-semibold text-cream">
                  <Link prefetch={false}
                    href={`/alternatives/${alt.slug}`}
                    className="underline decoration-line-strong underline-offset-4 transition-colors hover:decoration-amber"
                  >
                    {alt.name} alternative
                  </Link>
                </h2>
                <p className="mt-2 text-dune leading-relaxed text-pretty">{alt.description}</p>
              </li>
            ))}
          </ul>

          <div className="mt-12 flex flex-col gap-3 sm:flex-row">
            <Link
              href="/invite?ref=site-alternative"
              prefetch={false}
              data-track-location="alternatives-hub"
              className="inline-flex h-13 items-center justify-center gap-3 rounded-lg bg-amber px-7 font-semibold text-coal transition-colors hover:bg-amber-hot"
            >
              <FaDiscord className="h-5 w-5" aria-hidden="true" />
              Add Bypass to Discord
            </Link>
            <Link prefetch={false}
              href="/compare"
              className="inline-flex h-13 items-center justify-center rounded-lg border border-line-strong px-7 font-semibold text-cream transition-colors hover:border-amber/60"
            >
              Compare active bots
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
