"use client";

import NotFoundView from "@/components/common/NotFoundView";
import { routing } from "@/i18n/routing";
import { useLocale, useTranslations } from "next-intl";

/** Client component: its copy comes from the [locale] layout's provider (see layout.tsx). */
export default function NotFound() {
  const t = useTranslations("notFound");
  const locale = useLocale();
  return (
    <NotFoundView
      prefix={locale === routing.defaultLocale ? "" : `/${locale}`}
      copy={{ label: t("label"), body: t("body"), home: t("home"), commands: t("commands") }}
    />
  );
}
