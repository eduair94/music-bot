import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { SetupWizard } from "@/components/onboarding/SetupWizard";

// The dashboard layout's title template adds " · Bypass".
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("onboarding");
  return { title: t("page.title") };
}

export default function Page() {
  return <SetupWizard />;
}
