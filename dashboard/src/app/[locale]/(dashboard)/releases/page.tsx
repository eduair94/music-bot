import { auth } from "@/auth";
import { redirect } from "@/i18n/navigation";
import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { ReleasesClient } from "./ReleasesClient";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("releases");
  return { title: t("title") };
}

const DEMO = process.env.NEXT_PUBLIC_DASH_DEMO === "1";

export default async function ReleasesPage() {
  const session = await auth();
  if (!session && !DEMO) redirect({ href: "/login", locale: await getLocale() });

  return <ReleasesClient demo={!session} />;
}
