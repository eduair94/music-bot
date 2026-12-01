import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ActivityScreen } from "@/components/fest/activity/ActivityScreen";
import type { Locale } from "@/i18n/locales";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "activity" });
  return { title: t("metaTitle") };
}

export default function Page() {
  return <ActivityScreen />;
}
