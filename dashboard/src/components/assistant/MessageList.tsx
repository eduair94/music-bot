"use client";

import { Check, Loader2, LogIn, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { FaDiscord } from "react-icons/fa";
import type { ConfirmCard, ToolChip, UiMessage } from "./history";
import { MessageImages, type LoadImage } from "./Images";
import { Markdown } from "./MarkdownView";
import type { Skin } from "./skin";
import { inLocale } from "./localePath";
import type { ChatError } from "./useAssistantChat";
import { formatCountdown, signInHref } from "./widget";

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

interface MessageListProps {
  messages: UiMessage[];
  streaming: boolean;
  error: ChatError | null;
  skin: Skin;
  /** `window.location.origin`, empty until mounted (links render as text until then). */
  origin: string;
  path: string;
  /** False while the floating panel is closed; reopening scrolls to the newest message. */
  active: boolean;
  /** Shown instead of the conversation when there is none yet. */
  empty: ReactNode;
  /** The chat's messages are still in the account: being fetched, or that failed. */
  loading: boolean;
  loadFailed: boolean;
  /** An image of the open chat could not be saved in this browser. */
  imageNotKept: boolean;
  loadImage: LoadImage;
  onReload: () => void;
  onRetry: () => void;
  onConfirm: (messageId: string, cardId: string) => void;
  onCancel: (messageId: string, cardId: string) => void;
  /** A link inside an answer was followed. */
  onLinkNavigate?: (path: string) => void;
}

/**
 * The conversation: the visitor's messages on the right, answers on the left
 * with their tool chips, Confirm cards and sign-in prompt, then the error line.
 * A last question without a complete answer (the page was reloaded, the
 * connection dropped, the visitor stopped it) says so and can be asked again.
 * Keeps itself scrolled to the newest message unless the visitor scrolled up.
 */
export function MessageList({ messages, streaming, error, skin, origin, path, active, empty, loading, loadFailed, imageNotKept, loadImage, onReload, onRetry, onConfirm, onCancel, onLinkNavigate }: MessageListProps) {
  const t = useTranslations("assistant");
  const scrollRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const count = useRef(messages.length);

  const onScroll = () => {
    const el = scrollRef.current;
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
  };

  useLayoutEffect(() => {
    const el = scrollRef.current;
    // A new question always brings the view down to it.
    if (messages.length > count.current) stick.current = true;
    count.current = messages.length;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages, streaming, error]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!active || !el) return;
    stick.current = true;
    el.scrollTop = el.scrollHeight;
  }, [active]);

  const last = messages[messages.length - 1];
  const unfinished = streaming || error || !last ? null : last.role === "user" ? "unanswered" : last.cut ? "cutAnswer" : null;

  return (
    <div
      ref={scrollRef}
      onScroll={onScroll}
      role="log"
      aria-label={t("messagesLabel")}
      aria-busy={streaming || loading}
      data-clarity-mask="True"
      className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4 py-4 [scrollbar-gutter:stable]"
    >
      {messages.length === 0 ? (
        loading || loadFailed ? null : empty
      ) : (
        <div className="flex flex-col gap-5">
          {messages.map((m) =>
            m.role === "user" ? (
              <div key={m.id} className="flex flex-col items-end gap-2 ps-10">
                {m.images?.length ? <MessageImages images={m.images} load={loadImage} skin={skin} /> : null}
                <p className={cx("max-w-full whitespace-pre-wrap px-3 py-2 text-[15px] leading-relaxed [overflow-wrap:anywhere]", skin.userMessage)}>
                  <span className="sr-only">{t("you")}: </span>
                  {m.text}
                </p>
              </div>
            ) : (
              <div key={m.id} className="flex flex-col items-start gap-2.5 pr-4">
                <span className="sr-only">Bypass:</span>
                {m.tools?.length ? (
                  <ul className="flex max-w-full flex-wrap gap-1.5">
                    {m.tools.map((tool) => (
                      <ToolChipView key={tool.id} tool={tool} skin={skin} />
                    ))}
                  </ul>
                ) : null}
                {m.text ? <Markdown text={m.text} origin={origin} onNavigate={onLinkNavigate} className={cx("w-full text-[15px] leading-relaxed", skin.answer)} /> : null}
                {streaming && m === last && !m.text && !m.confirms?.length ? <Working text={t("thinking")} skin={skin} /> : null}
                {m.confirms?.map((c) => (
                  <ConfirmCardView key={c.id} card={c} skin={skin} onConfirm={() => onConfirm(m.id, c.id)} onCancel={() => onCancel(m.id, c.id)} />
                ))}
                {m.signin ? <SignInPrompt skin={skin} path={path} /> : null}
              </div>
            ),
          )}
        </div>
      )}
      {imageNotKept ? (
        <p role="status" className={cx("mt-3 text-sm", skin.muted)}>
          {t("images.notKept")}
        </p>
      ) : null}
      {error ? (
        <div role="alert" className="mt-5 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
          <span className={skin.error}>{error.message}</span>
          {error.code !== "budget_exhausted" && error.code !== "disabled" ? (
            <button type="button" onClick={onRetry} className={cx("cursor-pointer text-sm", skin.link)}>
              {t("retry")}
            </button>
          ) : null}
        </div>
      ) : null}
      {unfinished ? <Notice text={t(unfinished)} action={t("retry")} onAction={onRetry} skin={skin} /> : null}
      {loading ? (
        <div className={messages.length ? "mt-5" : undefined}>
          <Working text={t("chats.loading")} skin={skin} />
        </div>
      ) : null}
      {loadFailed ? <Notice text={t("chats.loadFailed")} action={t("retry")} onAction={onReload} skin={skin} /> : null}
    </div>
  );
}

/** A quiet line about the conversation with the one thing to do about it. */
function Notice({ text, action, onAction, skin }: { text: string; action: string; onAction: () => void; skin: Skin }) {
  return (
    <div className="mt-5 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
      <span className={skin.muted}>{text}</span>
      <button type="button" onClick={onAction} className={cx("cursor-pointer text-sm", skin.link)}>
        {action}
      </button>
    </div>
  );
}

function Working({ text, skin }: { text: string; skin: Skin }) {
  return (
    <p className={cx("flex items-center gap-2 text-sm", skin.faint)}>
      <Loader2 aria-hidden className={cx("size-3.5 motion-safe:animate-spin", skin.chipRunning)} />
      {text}
    </p>
  );
}

const CHIP_STATUS = { running: "working", ok: "toolOk", error: "toolError", signin: "toolSignIn" } as const satisfies Record<ToolChip["state"], string>;

function ToolChipView({ tool, skin }: { tool: ToolChip; skin: Skin }) {
  const t = useTranslations("assistant");
  const text =
    tool.state === "error"
      ? tool.summary || t("toolErrorChip", { label: tool.label })
      : tool.state === "running"
        ? `${tool.label}…`
        : tool.state === "signin"
          ? t("toolSignInChip", { label: tool.label })
          : tool.label;
  // A tool waiting on sign-in did not fail: the sign-in prompt below the answer says what to do.
  const title = tool.state === "signin" ? t("toolSignIn") : tool.summary || tool.label;
  return (
    <li className={cx("inline-flex min-w-0 max-w-full items-center gap-1.5 px-2 py-1 text-xs", skin.chip)} title={title}>
      {tool.state === "running" ? (
        <Loader2 aria-hidden className={cx("size-3 shrink-0 motion-safe:animate-spin", skin.chipRunning)} />
      ) : tool.state === "ok" ? (
        <Check aria-hidden strokeWidth={2.5} className={cx("size-3 shrink-0", skin.chipOk)} />
      ) : tool.state === "signin" ? (
        <LogIn aria-hidden strokeWidth={2.25} className={cx("size-3 shrink-0", skin.faint)} />
      ) : (
        <X aria-hidden strokeWidth={2.5} className={cx("size-3 shrink-0", skin.chipError)} />
      )}
      <span className="truncate">{text}</span>
      <span className="sr-only"> ({t(CHIP_STATUS[tool.state])})</span>
    </li>
  );
}

/** Re-renders every second while `on`, so a countdown moves. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [on]);
  return now;
}

function ConfirmCardView({ card, skin, onConfirm, onCancel }: { card: ConfirmCard; skin: Skin; onConfirm: () => void; onCancel: () => void }) {
  const t = useTranslations("assistant");
  const pending = card.state === "pending";
  const now = useNow(pending);
  // Without its token (a chat that was reloaded) the button would do nothing.
  const expired = card.state === "expired" || (pending && (!card.token || now >= card.expiresAt));
  const open = pending && !expired;
  const running = card.state === "running";

  let verdict: ReactNode = null;
  if (expired) verdict = <span className={skin.faint}>{t("expired")}</span>;
  else if (card.state === "cancelled") verdict = <span className={skin.faint}>{t("cancelled")}</span>;
  // Used before (another tab, a double click): neutral, since this press ran nothing.
  else if (card.state === "handled") verdict = <span className={skin.faint}>{t("confirmHandled")}</span>;
  // Confirm was sent and the page went away before the answer: it may have run.
  else if (card.state === "unknown") verdict = <span className={skin.muted}>{t("confirmUnknown")}</span>;
  else if (card.state === "done")
    verdict = (
      <span className="inline-flex items-start gap-1.5">
        <Check aria-hidden strokeWidth={2.5} className={cx("mt-0.5 size-3.5 shrink-0", skin.chipOk)} />
        {card.outcome || t("confirmDone")}
      </span>
    );
  else if (card.state === "failed")
    verdict = (
      <span className="inline-flex items-start gap-1.5">
        <X aria-hidden strokeWidth={2.5} className={cx("mt-0.5 size-3.5 shrink-0", skin.chipError)} />
        {card.outcome || t("confirmFailed")}
      </span>
    );

  return (
    <section aria-label={card.title} className={cx("w-full p-3.5", skin.card)}>
      <p className="text-[15px] font-semibold leading-snug">{card.title}</p>
      {card.lines.length ? (
        <ul className={cx("mt-1.5 space-y-0.5 text-[13.5px] leading-snug [overflow-wrap:anywhere]", skin.muted)}>
          {card.lines.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      ) : null}
      {open || running ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" onClick={onConfirm} disabled={running} aria-busy={running || undefined} className={cx("h-9 cursor-pointer px-4 text-sm", skin.primary)}>
            {running ? t("working") : t("confirm")}
          </button>
          <button type="button" onClick={onCancel} disabled={running} className={cx("h-9 cursor-pointer px-4 text-sm", skin.secondary)}>
            {t("cancel")}
          </button>
          {open ? (
            <span className={cx("ml-auto text-xs", skin.faint)}>
              {t("expiresIn")} <span className={skin.countdown}>{formatCountdown(card.expiresAt - now)}</span>
            </span>
          ) : null}
        </div>
      ) : (
        <p role="status" className="mt-2.5 text-[13.5px] leading-snug">
          {verdict}
        </p>
      )}
    </section>
  );
}

function SignInPrompt({ skin, path }: { skin: Skin; path: string }) {
  const t = useTranslations("assistant");
  return (
    <div className="flex flex-col items-start gap-2">
      <p className={cx("text-sm", skin.muted)}>{t("signInPrompt")}</p>
      <SignInButton path={path} skin={skin} />
    </div>
  );
}

/** Discord-branded, so it keeps Discord's blurple in both skins (DESIGN.md allows it on login buttons). */
export function SignInButton({ path, skin }: { path: string; skin: Skin }) {
  const t = useTranslations("assistant");
  const locale = useLocale();
  return (
    <Link
      href={inLocale(locale, signInHref(path))}
      prefetch={false}
      className={cx("inline-flex h-9 items-center gap-2 bg-blurple px-4 text-sm font-semibold text-white transition-colors hover:bg-blurple-deep", skin.radius)}
    >
      <FaDiscord aria-hidden className="size-4" />
      {t("signInButton")}
    </Link>
  );
}
