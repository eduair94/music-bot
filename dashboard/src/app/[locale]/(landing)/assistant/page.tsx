/**
 * /assistant: the site assistant as a page (the floating bubble is hidden
 * here, so only this chat runs). Static: the panel reads the session from
 * /api/assistant/status in the browser.
 */

import AssistantPanel from "@/components/assistant/AssistantPanel";
import { WidgetBoundary } from "@/components/assistant/WidgetBoundary";
import type { Locale } from "@/i18n/locales";
import { Link } from "@/i18n/navigation";
import { localizedPath, pageAlternates } from "@/i18n/seo";
import { social } from "@/lib/seo";
import { Metadata } from "next";
import { useTranslations } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = (await params).locale as Locale;
  const t = await getTranslations({ locale, namespace: "assistant.page" });
  const description = t("metaDescription");
  return {
    title: t("title"),
    description,
    alternates: pageAlternates(locale, "/assistant"),
    ...social({ locale, title: t("socialTitle"), description, url: localizedPath(locale, "/assistant") }),
  };
}

/** What the page shows if the chat itself fails: the offline line, never the site's error screen. */
function Unavailable() {
  const t = useTranslations("assistant");
  return (
    <div role="status" className="rounded-xl border border-line bg-panel px-5 py-6">
      <p className="text-[15px] leading-relaxed text-dune">{t("offline")}</p>
      <Link prefetch={false} href="/commands" className="mt-2 inline-block text-sm text-amber underline underline-offset-2 hover:text-amber-hot">
        {t("offlineLink")}
      </Link>
    </div>
  );
}

export default async function AssistantPage({ params }: Props) {
  setRequestLocale((await params).locale as Locale);
  const t = await getTranslations("assistant.page");
  return (
    <div className="pt-18">
      <section className="py-10 lg:py-16">
        <div className="shell">
          <div className="max-w-3xl">
            <h1 className="font-display text-4xl font-bold tracking-tight text-balance md:text-5xl">{t("title")}</h1>
            <p className="mt-3 max-w-[60ch] text-dune">{t("lede")}</p>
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
