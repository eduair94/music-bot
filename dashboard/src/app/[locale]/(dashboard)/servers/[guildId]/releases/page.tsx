import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { FeedScreen } from "@/components/fest/releases/FeedScreen";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("releases");
  return { title: t("title") };
}

export default function Page() {
  return <FeedScreen />;
}
