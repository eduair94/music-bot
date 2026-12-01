"use client";

import { LogOut } from "lucide-react";
import { signOut } from "next-auth/react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import type { Locale } from "@/i18n/locales";
import { localizedPath } from "@/i18n/seo";
import { Button } from "../ui";

/** Sign out; with `callbackUrl="/login"` it doubles as "sign in again" when the Discord token went stale. */
export function SignOutButton({
  className,
  label,
  callbackUrl = "/",
  icon = true,
}: {
  className?: string;
  /** Defaults to "Sign out" in the page's language. */
  label?: string;
  /** Internal path without a locale prefix; the current language's prefix is added. */
  callbackUrl?: string;
  icon?: boolean;
}) {
  const t = useTranslations("account");
  const locale = useLocale() as Locale;
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="outline"
      className={className}
      busy={busy}
      onClick={() => {
        setBusy(true);
        void signOut({ callbackUrl: localizedPath(locale, callbackUrl) });
      }}
    >
      {icon ? <LogOut size={16} /> : null} {label ?? t("signOut")}
    </Button>
  );
}
