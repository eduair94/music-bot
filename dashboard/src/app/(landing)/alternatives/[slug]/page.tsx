/**
 * "Alternative to X" page: one per entry in data/alternatives.ts, prerendered
 * at build time. Claims about the other bot come with their source; the
 * "what you need" rows only describe Bypass.
 */

import {
  alternatives,
  alternativesCheckedOn,
  faqFor,
  getAlternative,
  needs,
  type Alternative,
} from "@/data/alternatives";
import { SITE_URL } from "@/lib/site";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FaDiscord } from "react-icons/fa";
import { social } from "@/lib/seo";

export const dynamicParams = false;

export function generateStaticParams() {
  return alternatives.map((alt) => ({ slug: alt.slug }));
}

interface PageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const alt = getAlternative((await params).slug);
  if (!alt) return {};
  const url = `/alternatives/${alt.slug}`;
  return {
    title: alt.title,
    description: alt.description,
    alternates: { canonical: url },
    ...social({ title: alt.title, description: alt.description, url }),
  };
}

const checkedOnLong = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
}).format(new Date(`${alternativesCheckedOn}T00:00:00Z`));

const subheading = "font-display text-2xl md:text-3xl font-bold tracking-[-0.02em] text-cream text-balance";
const bodyText = "text-dune leading-relaxed text-pretty";
const inlineLink =
  "text-cream underline decoration-line-strong underline-offset-4 transition-colors hover:decoration-amber";
const sourceLinkClass =
  "inline-block py-0.5 text-sm text-dust underline decoration-line-strong underline-offset-4 transition-colors hover:text-cream hover:decoration-amber";
const ctaButton =
  "inline-flex h-13 items-center justify-center gap-3 rounded-lg bg-amber px-7 font-semibold text-coal transition-colors hover:bg-amber-hot";
const outlineButton =
  "inline-flex h-13 items-center justify-center rounded-lg border border-line-strong px-7 font-semibold text-cream transition-colors hover:border-amber/60";

function AddButton({ alt, spot }: { alt: Alternative; spot: string }) {
  return (
    <Link
      href="/invite?ref=site-alternative"
      prefetch={false}
      data-track-location={`alternative-${alt.slug}-${spot}`}
      className={ctaButton}
    >
      <FaDiscord className="h-5 w-5" aria-hidden="true" />
      Add Bypass to Discord
    </Link>
  );
}

export default async function AlternativePage({ params }: PageProps) {
  const alt = getAlternative((await params).slug);
  if (!alt) notFound();

  const others = alternatives.filter((a) => a.slug !== alt.slug);
  const faq = faqFor(alt);

  const breadcrumbs = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Alternatives", item: `${SITE_URL}/alternatives` },
      { "@type": "ListItem", position: 2, name: alt.name, item: `${SITE_URL}/alternatives/${alt.slug}` },
    ],
  };

  return (
    <div className="pt-18">
      <script
        type="application/ld+json"
        // JSON is escaped so a "<" in copy can never close the script tag.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbs).replace(/</g, "\\u003c") }}
      />

      <section className="pt-12 pb-20 lg:pt-20 lg:pb-24" aria-labelledby="alt-title">
        <div className="shell">
          <nav aria-label="Breadcrumb" className="mb-8">
            <ol className="flex flex-wrap items-center gap-x-2 text-sm text-dune" role="list">
              <li>
                <Link prefetch={false}
                  href="/alternatives"
                  className="underline decoration-line-strong underline-offset-4 transition-colors hover:text-cream hover:decoration-amber"
                >
                  Alternatives
                </Link>
              </li>
              <li aria-hidden="true" className="text-dust">
                ›
              </li>
              <li aria-current="page" className="text-cream/80">
                {alt.name}
              </li>
            </ol>
          </nav>

          <div className="max-w-[46rem]">
            <p className="console-label">{alt.status}</p>
            <h1
              id="alt-title"
              className="mt-3 font-display text-4xl md:text-5xl font-bold tracking-[-0.03em] text-cream text-balance"
            >
              {alt.h1}
            </h1>
            <p className={`mt-6 text-lg ${bodyText}`}>{alt.lede}</p>
            <div className="mt-10 flex flex-col gap-3 sm:flex-row">
              <AddButton alt={alt} spot="top" />
              <a href="#what-happened" className={outlineButton}>
                What happened to {alt.name}
              </a>
            </div>
          </div>
        </div>
      </section>

      <section
        id="what-happened"
        className="scroll-mt-24 py-20 lg:py-24 bg-panel/40 border-y border-line"
        aria-labelledby="facts-title"
      >
        <div className="shell grid gap-x-8 gap-y-8 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <h2 id="facts-title" className={subheading}>
              {alt.slug === "jockie-music" ? `About ${alt.name}` : `What happened to ${alt.name}`}
            </h2>
            <p className={`mt-4 text-sm ${bodyText}`}>Each line links to where it comes from. Checked on {checkedOnLong}.</p>
          </div>
          <ul className="lg:col-span-8" role="list">
            {alt.facts.map((fact) => (
              <li key={fact.text} className="border-t border-line py-4 first:border-t-0 first:pt-0">
                <p className={bodyText}>{fact.text}</p>
                {fact.source ? (
                  <p className="mt-1">
                    <a href={fact.source.url} target="_blank" rel="noopener noreferrer" className={sourceLinkClass}>
                      {fact.source.label}
                      <span className="sr-only"> (opens in a new tab)</span>
                    </a>
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="py-20 lg:py-24" aria-labelledby="needs-title">
        <div className="shell">
          <h2 id="needs-title" className={subheading}>
            What you need from a music bot, and how Bypass does it
          </h2>
          <dl className="mt-10 grid gap-x-8 md:grid-cols-2">
            {needs.map((row) => (
              <div key={row.need} className="border-t border-line py-5">
                <dt className="font-display text-lg font-semibold text-cream text-pretty">{row.need}</dt>
                <dd className={`mt-2 ${bodyText}`}>
                  {row.bypass}
                  {row.guide ? (
                    <>
                      {" "}
                      <Link prefetch={false} href={`/commands/${row.guide}`} className={inlineLink}>
                        Guide
                      </Link>
                    </>
                  ) : null}
                </dd>
              </div>
            ))}
          </dl>
          <div className="mt-12">
            <AddButton alt={alt} spot="needs" />
          </div>
        </div>
      </section>

      <section className="py-20 lg:py-24 bg-panel/40 border-y border-line" aria-labelledby="otherwise-title">
        <div className="shell max-w-[46rem]">
          <h2 id="otherwise-title" className={subheading}>
            When something else may suit you better
          </h2>
          <p className={`mt-6 text-lg ${bodyText}`}>{alt.otherwise}</p>
          <p className={`mt-4 ${bodyText}`}>
            For more bots side by side, every claim sourced, see{" "}
            <Link prefetch={false} href="/compare" className={inlineLink}>
              Discord music bots compared
            </Link>
            .
          </p>
        </div>
      </section>

      <section className="py-20 lg:py-24" aria-labelledby="faq-title">
        <div className="shell max-w-[46rem]">
          <h2 id="faq-title" className={subheading}>
            Questions
          </h2>
          <div className="mt-8">
            {faq.map((item) => (
              <details key={item.q} className="group border-t border-line py-5 last:border-b">
                <summary className="cursor-pointer list-none font-display text-lg font-semibold text-cream marker:hidden">
                  <span className="flex items-start justify-between gap-4">
                    {item.q}
                    <span aria-hidden="true" className="text-dust transition-transform group-open:rotate-45">
                      +
                    </span>
                  </span>
                </summary>
                <p className={`mt-3 ${bodyText}`}>{item.a}</p>
              </details>
            ))}
          </div>
          <p className={`mt-8 text-sm ${bodyText}`}>
            Read the{" "}
            <Link prefetch={false} href="/install" className={inlineLink}>
              installation guide
            </Link>
            , the{" "}
            <Link prefetch={false} href="/commands" className={inlineLink}>
              command list
            </Link>{" "}
            or the{" "}
            <Link href="/status" prefetch={false} className={inlineLink}>
              live status
            </Link>
            .
          </p>
        </div>
      </section>

      <section className="py-20 lg:py-24 bg-panel/40 border-t border-line" aria-labelledby="more-title">
        <div className="shell grid gap-x-8 gap-y-10 lg:grid-cols-12">
          <div className="lg:col-span-6">
            <h2 id="more-title" className="font-display text-xl font-semibold text-cream">
              Other alternatives
            </h2>
            <ul className="mt-4 space-y-2" role="list">
              {others.map((o) => (
                <li key={o.slug}>
                  <Link prefetch={false} href={`/alternatives/${o.slug}`} className={inlineLink}>
                    {o.name} alternative
                  </Link>
                  <span className="text-sm text-dust"> · {o.status}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="lg:col-span-5 lg:col-start-8">
            <h2 className="font-display text-xl font-semibold text-cream">Spot an error?</h2>
            <p className={`mt-3 ${bodyText}`}>
              Bots change. If something here is wrong or out of date, post it in the support server with a link and we
              will fix the page.
            </p>
            <Link
              href="/support"
              prefetch={false}
              className="mt-6 inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-line-strong px-5 text-sm font-semibold text-cream transition-colors hover:border-amber/60"
            >
              <FaDiscord className="h-4 w-4" aria-hidden="true" />
              Report it in the support server
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
