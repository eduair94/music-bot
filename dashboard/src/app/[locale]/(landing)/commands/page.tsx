/**
 * Commands Page
 *
 * Full page listing all bot commands with filtering and search
 */

import Commands from "@/components/landing/Commands";
import type { Locale } from "@/i18n/locales";
import { localizedPath, pageAlternates } from "@/i18n/seo";
import { commandPageSlugs } from "@/data/commandDocs";
import { COMMAND_COUNT } from "@/data/commands";
import { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { social } from "@/lib/seo";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = (await params).locale as Locale;
  const t = await getTranslations({ locale, namespace: "commandsData.index" });
  const description = t("description", { count: COMMAND_COUNT });
  return {
    title: t("title"),
    description,
    alternates: pageAlternates(locale, "/commands"),
    ...social({ locale, 
      title: t("ogTitle"),
      description,
      url: localizedPath(locale, "/commands"),
    }),
  };
}

export default async function CommandsPage({ params }: Props) {
  setRequestLocale((await params).locale as Locale);
  return (
    <div className="pt-18">
      <Commands headingLevel="h1" pages={commandPageSlugs} />
    </div>
  );
}
