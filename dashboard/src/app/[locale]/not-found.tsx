import NotFoundView from "@/components/common/NotFoundView";
import { routing } from "@/i18n/routing";
import { getLocale, getTranslations } from "next-intl/server";

/**
 * Server component: the locale comes from the middleware's request header, so the
 * 404 renders as full HTML in the visitor's language (no client-side fallback).
 */
export default async function NotFound() {
  const locale = await getLocale();
  const t = await getTranslations("notFound");
  return (
    <NotFoundView
      prefix={locale === routing.defaultLocale ? "" : `/${locale}`}
      copy={{ label: t("label"), body: t("body"), home: t("home"), commands: t("commands") }}
    />
  );
}
