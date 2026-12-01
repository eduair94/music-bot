import { auth } from "@/auth";
import { redirect } from "@/i18n/navigation";
import type { Locale } from "@/i18n/locales";
import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { CollectionsClient } from "./CollectionsClient";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "account.collections" });
  return { title: t("title") };
}

const DEMO = process.env.NEXT_PUBLIC_DASH_DEMO === "1";

export default async function CollectionsPage() {
  const session = await auth();
  if (!session && !DEMO) redirect({ href: "/login", locale: await getLocale() });

  return <CollectionsClient demo={!session} />;
}
