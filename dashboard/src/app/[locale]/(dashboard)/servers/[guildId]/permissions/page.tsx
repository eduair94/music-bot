import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PermissionsEditor } from "@/components/fest/permissions/PermissionsEditor";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("permissions");
  return { title: t("title") };
}

export default function PermissionsPage() {
  return <PermissionsEditor />;
}
