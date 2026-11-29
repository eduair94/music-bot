import type { Metadata } from "next";
import { SetupWizard } from "@/components/onboarding/SetupWizard";
import { S } from "@/components/onboarding/strings";

// The dashboard layout's title template adds " · Bypass".
export const metadata: Metadata = { title: S.page.title };

export default function Page() {
  return <SetupWizard />;
}
