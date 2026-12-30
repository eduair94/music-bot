"use client";

/**
 * The feedback dialog (lazy chunk, see FeedbackTrigger), printed on the bill
 * on the site and in the dashboard; `skin` ("studio" = public site, "fest" =
 * dashboard) only picks the analytics source. Native <dialog> with showModal(): the page behind
 * is inert, Esc closes, focus returns to the trigger on close.
 */
import { track } from "@/lib/analytics/track";
import { EMPTY_CONTACT, withAccountEmail } from "@/lib/feedback/contact-field";
import {
  DIALOG_KINDS,
  FEEDBACK_CONTACT_MAX,
  FEEDBACK_MESSAGE_MAX,
  FEEDBACK_MESSAGE_MIN,
  type DialogKind,
} from "@/lib/feedback/validate";
import { getSession } from "next-auth/react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { SUPPORT_INVITE_URL } from "../../../../shared/links";
import type { FeedbackSkin } from "./FeedbackTrigger";

interface Skin {
  dialog: string;
  title: string;
  lede: string;
  label: string;
  hint: string;
  segment: string;
  segmentOption: string;
  field: string;
  counter: string;
  error: string;
  primary: string;
  secondary: string;
  link: string;
  closeButton: string;
  rule: string;
}

const SKINS: Record<"fest", Skin> = {
  fest: {
    dialog:
      "m-auto w-[min(32rem,calc(100vw-2rem))] max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-[4px] border-2 border-ink bg-paper p-0 text-ink shadow-[0_24px_60px_-20px_rgb(21_21_21/0.55)] backdrop:bg-[rgb(21_21_21/0.45)]",
    title: "bill text-[34px]",
    lede: "mt-1.5 text-sm leading-relaxed text-ink-2",
    label: "block text-sm font-semibold text-ink",
    hint: "mt-1 text-xs text-ink-3",
    segment: "mt-2 grid grid-cols-4 overflow-hidden rounded-[4px] border border-ink",
    segmentOption:
      "cursor-pointer border-l border-ink px-2 py-2 text-center text-sm font-semibold text-ink transition-colors first:border-l-0 hover:bg-ink/[0.06] has-[:checked]:bg-ink has-[:checked]:text-stock has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-4 has-[:focus-visible]:outline-stock",
    field:
      "mt-2 w-full rounded-[4px] border border-ink/30 bg-paper px-3 py-2 text-sm text-ink placeholder:text-ink-3 transition-colors focus:border-ink focus:outline-none",
    counter: "clock text-xs text-ink-3",
    error: "text-sm font-semibold text-now",
    primary:
      "inline-flex h-10 items-center justify-center rounded-[4px] bg-ink px-4 text-sm font-semibold text-stock transition-colors hover:bg-ink-2 disabled:cursor-not-allowed disabled:opacity-55",
    secondary: "inline-flex h-10 items-center justify-center rounded-[4px] px-3 text-sm font-semibold text-ink transition-colors hover:bg-ink/[0.06]",
    link: "font-semibold text-ink underline underline-offset-2",
    closeButton: "rounded-[4px] p-1.5 text-ink-3 transition-colors hover:bg-ink/[0.06] hover:text-ink",
    rule: "border-rule",
  },
};

type Phase = "form" | "sending" | "done";

export default function FeedbackDialog({
  skin,
  open,
  seq,
  kind: requestedKind,
  context,
  onClose,
}: {
  skin: FeedbackSkin;
  open: boolean;
  /** Increments on every open request, so a repeated request re-applies `kind`. */
  seq: number;
  kind?: DialogKind;
  context?: string;
  onClose: () => void;
}) {
  const t = useTranslations("feedback");
  const s = SKINS.fest;
  const source = skin === "fest" ? "dashboard" : "site";
  const ref = useRef<HTMLDialogElement>(null);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  const pressedOnBackdrop = useRef(false);
  const id = useId();

  const [kind, setKind] = useState<DialogKind>(requestedKind ?? "idea");
  const [message, setMessage] = useState("");
  const [contact, setContact] = useState(EMPTY_CONTACT);
  const [quoteOk, setQuoteOk] = useState(false);
  const [website, setWebsite] = useState("");
  const [phase, setPhase] = useState<Phase>("form");
  const [error, setError] = useState<string | null>(null);

  // Open / close the native dialog with the host's state.
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      if (requestedKind && DIALOG_KINDS.includes(requestedKind)) setKind(requestedKind);
      dialog.showModal();
      messageRef.current?.focus();
      track("feedback_open", { source });
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open, seq, requestedKind, source]);

  // Signed in: the answer goes to the account's email unless the person changes it.
  useEffect(() => {
    if (!open) return;
    let current = true;
    void getSession().then((session) => {
      if (current) setContact((field) => withAccountEmail(field, session?.user?.email));
    });
    return () => {
      current = false;
    };
  }, [open]);

  const handleClosed = () => {
    // Keep a draft for the next open; start fresh after a successful send.
    if (phase === "done") {
      setMessage("");
      setContact(EMPTY_CONTACT);
      setQuoteOk(false);
      setPhase("form");
    }
    setError(null);
    onClose();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (phase === "sending") return;
    const text = message.trim();
    if (text.length < FEEDBACK_MESSAGE_MIN) {
      setError(t("dialog.tooShort", { min: FEEDBACK_MESSAGE_MIN }));
      messageRef.current?.focus();
      return;
    }
    setPhase("sending");
    setError(null);
    try {
      const res = await fetch("/api/public/feedback", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind,
          message: text,
          contact: contact.value.trim() || undefined,
          quoteOk: kind === "praise" ? quoteOk : undefined,
          context: context ?? window.location.pathname,
          source,
          website,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || body.ok === false) {
        setError(body.error || t("dialog.networkError"));
        setPhase("form");
        return;
      }
      track("feedback_submit", { kind, source });
      setPhase("done");
    } catch {
      setError(t("dialog.networkError"));
      setPhase("form");
    }
  };

  const remaining = FEEDBACK_MESSAGE_MAX - message.length;
  const titleId = `${id}-title`;
  const ledeId = `${id}-lede`;
  const errorId = `${id}-error`;

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={ledeId}
      className={s.dialog}
      onClose={handleClosed}
      onMouseDown={(e) => {
        pressedOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        // A click on the backdrop lands on the <dialog> itself (the content fills it with padding).
        if (pressedOnBackdrop.current && e.target === e.currentTarget) ref.current?.close();
        pressedOnBackdrop.current = false;
      }}
    >
      <div className="p-5 sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id={titleId} className={s.title}>
              {phase === "done" ? t("dialog.doneTitle") : t("dialog.title")}
            </h2>
            <p id={ledeId} className={s.lede}>
              {phase === "done" ? t("dialog.doneBody") : t("dialog.lede")}
            </p>
          </div>
          <button type="button" aria-label={t("dialog.close")} className={`shrink-0 cursor-pointer ${s.closeButton}`} onClick={() => ref.current?.close()}>
            <svg width="14" height="14" viewBox="0 0 12 12" aria-hidden="true">
              <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.6" />
            </svg>
          </button>
        </div>

        {phase === "done" ? (
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
            <a
              href={SUPPORT_INVITE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={s.link}
              // The delegated click listener (Analytics.tsx) sends support_click once.
              data-track-location="feedback_dialog"
            >
              {t("dialog.doneLink")}
              <span className="sr-only"> {t("newTab")}</span>
            </a>
            <button type="button" className={`cursor-pointer ${s.primary}`} onClick={() => ref.current?.close()}>
              {t("dialog.doneClose")}
            </button>
          </div>
        ) : (
          <form className="mt-5 space-y-5" onSubmit={submit} noValidate>
            <fieldset>
              <legend className={s.label}>{t("dialog.kindLegend")}</legend>
              <div className={s.segment}>
                {DIALOG_KINDS.map((k) => (
                  <label key={k} className={s.segmentOption}>
                    <input
                      type="radio"
                      name={`${id}-kind`}
                      value={k}
                      checked={kind === k}
                      onChange={() => setKind(k)}
                      className="sr-only"
                    />
                    {t(`dialog.kinds.${k}`)}
                  </label>
                ))}
              </div>
            </fieldset>

            <div>
              <div className="flex items-baseline justify-between gap-3">
                <label htmlFor={`${id}-message`} className={s.label}>
                  {t(`dialog.messageLabel.${kind}`)}
                </label>
                <span className={s.counter} aria-live="polite">
                  {remaining < 200 ? t("dialog.remaining", { count: remaining }) : `${message.length} / ${FEEDBACK_MESSAGE_MAX}`}
                </span>
              </div>
              <textarea
                ref={messageRef}
                id={`${id}-message`}
                name="message"
                required
                rows={5}
                maxLength={FEEDBACK_MESSAGE_MAX}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder={t(`dialog.messagePlaceholder.${kind}`)}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? errorId : undefined}
                className={`${s.field} min-h-28 resize-y`}
              />
            </div>

            <div>
              <label htmlFor={`${id}-contact`} className={s.label}>
                {t("dialog.contactLabel")}
              </label>
              <input
                id={`${id}-contact`}
                name="contact"
                type="text"
                autoComplete="off"
                maxLength={FEEDBACK_CONTACT_MAX}
                value={contact.value}
                onChange={(e) => {
                  const { value } = e.target;
                  setContact((field) => ({ ...field, value }));
                }}
                aria-describedby={`${id}-contact-hint`}
                className={`${s.field} h-10`}
              />
              <p id={`${id}-contact-hint`} className={s.hint}>
                {t("dialog.contactHint")}
              </p>
            </div>

            {kind === "praise" ? (
              <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                <input
                  type="checkbox"
                  checked={quoteOk}
                  onChange={(e) => setQuoteOk(e.target.checked)}
                  className="h-4 w-4 accent-[#151515]"
                />
                {t("dialog.quoteLabel")}
              </label>
            ) : null}

            {/* Honeypot: hidden from people and assistive tech, bots fill it in. */}
            <div aria-hidden="true" className="sr-only">
              <label>
                Website
                <input type="text" name="website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
              </label>
            </div>

            {error ? (
              <p id={errorId} role="alert" className={s.error}>
                {error}
              </p>
            ) : null}

            <div className={`flex items-center justify-end gap-2 border-t pt-4 ${s.rule}`}>
              <button type="button" className={`cursor-pointer ${s.secondary}`} onClick={() => ref.current?.close()}>
                {t("dialog.cancel")}
              </button>
              <button type="submit" className={`cursor-pointer ${s.primary}`} disabled={phase === "sending"}>
                {phase === "sending" ? t("dialog.sending") : t("dialog.submit")}
              </button>
            </div>
          </form>
        )}
      </div>
    </dialog>
  );
}
