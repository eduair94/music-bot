"use client";

import { openFeedback } from "@/components/feedback/open";
import { useToast } from "@/components/fest/Toast";
import { Button } from "@/components/fest/ui";
import { Bug, Check, Copy, Lightbulb } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

/** The personal invite link with its copy button; the field stays selectable when copying is blocked. */
export function InviteLink({ url }: { url: string }) {
  const t = useTranslations("pass.invite");
  const { push } = useToast();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      push({ title: t("copied") });
      setTimeout(() => setCopied(false), 2000);
    } catch {
      push({ tone: "error", title: t("blocked") });
    }
  };
  return (
    <div className="flex flex-wrap gap-2">
      <input
        readOnly
        value={url}
        aria-label={t("label")}
        onFocus={(e) => e.currentTarget.select()}
        data-clarity-mask="True"
        className="h-10 min-w-0 flex-[1_1_16rem] rounded-[4px] border border-ink/30 bg-paper px-3 text-[14px] text-ink"
      />
      <Button variant="ink" onClick={copy}>
        {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />} {t("copy")}
      </Button>
    </div>
  );
}

/** Opens the site's feedback form with the kind already picked. */
export function FeedbackButtons() {
  const t = useTranslations("pass.feedback");
  return (
    <div className="flex flex-wrap gap-2">
      <Button onClick={() => openFeedback({ kind: "idea", context: "/pass" })}>
        <Lightbulb size={16} aria-hidden /> {t("idea")}
      </Button>
      <Button onClick={() => openFeedback({ kind: "bug", context: "/pass" })}>
        <Bug size={16} aria-hidden /> {t("bug")}
      </Button>
    </div>
  );
}
