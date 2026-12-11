"use client";

/**
 * Cookie consent prompt for visitors who must opt in (EEA, UK, Switzerland),
 * and the "Cookie settings" dialog for everyone. Reject sits beside Accept with
 * the same size and weight. Fixed to the viewport, so it never moves the page.
 * Lives in the root layout: neutral dark card, readable on the landing's coal
 * and on the dashboard's light stock alike.
 */

import { Link } from "@/i18n/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef } from "react";
import type { ConsentChoice } from "@/lib/analytics/config";

const buttonClass =
  "h-11 rounded-[4px] border border-ink bg-paper px-4 text-sm font-semibold text-ink transition-colors hover:bg-ink hover:text-stock";

export default function ConsentBanner({
  manual,
  onChoice,
  onClose,
}: {
  /** Opened from "Cookie settings": the dialog takes focus and hands it back when closed. */
  manual: boolean;
  onChoice: (choice: ConsentChoice) => void;
  /** Escape closes without changing anything (offered when opened from Cookie settings). */
  onClose?: () => void;
}) {
  const t = useTranslations("common.cookies");
  const id = useId();
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!manual) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.current?.focus();
    return () => {
      if (opener?.isConnected) opener.focus();
    };
  }, [manual]);

  useEffect(() => {
    if (!onClose) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      ref={dialog}
      tabIndex={-1}
      role="dialog"
      aria-modal="false"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-body`}
      className="fest fixed inset-x-4 bottom-[calc(1rem+env(safe-area-inset-bottom,0px))] z-[75] mx-auto !min-h-0 max-w-md rounded-[4px] border-2 border-ink !bg-paper !bg-none p-5 text-ink shadow-[0_18px_40px_-22px_rgb(21_21_21/0.6)] sm:inset-x-auto sm:left-6 sm:mx-0 sm:w-[26rem] focus:outline-none"
    >
      <h2 id={`${id}-title`} className="bill text-[26px]">
        {t("title")}
      </h2>
      <p id={`${id}-body`} className="mt-2 text-sm leading-relaxed text-ink-2">
        {t("body")}{" "}
        <Link href="/privacy#cookies" prefetch={false} className="font-semibold text-ink underline underline-offset-2">
          {t("details")}
        </Link>
      </p>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <button type="button" onClick={() => onChoice("denied")} className={buttonClass}>
          {t("reject")}
        </button>
        <button type="button" onClick={() => onChoice("granted")} className={buttonClass}>
          {t("accept")}
        </button>
      </div>
    </div>
  );
}
