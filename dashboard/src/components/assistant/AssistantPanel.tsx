"use client";

import { track } from "@/lib/analytics/track";
import { ArrowUp, Square, X } from "lucide-react";
import { Link, usePathname } from "@/i18n/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Anybody, Public_Sans } from "next/font/google";
import { useRouter } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { MAX_USER_CHARS } from "../../lib/assistant/validate";
import { MessageList, SignInButton } from "./MessageList";
import { inLocale } from "./localePath";
import { SKINS } from "./skin";
import { isDashboardPath, suggestionsFor } from "./suggestions";
import { useAssistantChat } from "./useAssistantChat";
import { createEventTracker, parseStatus, type AssistantStatus } from "./widget";

// The fest skin's faces. The dashboard layout loads them for its own pages, but
// the floating panel lives in the root layout, outside that wrapper. Not
// preloaded: a browser fetches them only when a fest panel renders text.
const publicSans = Public_Sans({ subsets: ["latin"], display: "swap", variable: "--font-public", preload: false });
const anybody = Anybody({ subsets: ["latin"], axes: ["wdth"], display: "swap", variable: "--font-anybody", preload: false });

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

/** Same breakpoint as the card/sheet switch in globals.css (`.assistant-sheet`). */
const WIDE = "(min-width: 48rem)";

/** Show the character count once the draft is this close to the cap. */
const COUNT_FROM = MAX_USER_CHARS - 200;

export interface AssistantPanelProps {
  /** `floating`: the bubble's card (a full-screen sheet on phones). `page`: in the flow of /assistant. */
  mode: "floating" | "page";
  /** Floating only: whether it shows. It stays mounted while closed, so an answer keeps arriving. */
  open?: boolean;
  onClose?: () => void;
  /** Floating only: something new arrived that the visitor has not seen (the sheet collapsed, or an answer finished while closed). */
  onUnread?: () => void;
  /** The status check said the assistant is switched off. */
  onOffline?: () => void;
  /** Called once mounted, so the bubble can step aside only when there is a panel to show. */
  onReady?: () => void;
}

/** Children of <body> that never show anything, plus the route announcer, which must keep talking. */
const NOT_PAGE = new Set(["SCRIPT", "STYLE", "LINK", "META", "TITLE", "NOSCRIPT", "TEMPLATE", "NEXT-ROUTE-ANNOUNCER"]);

/**
 * Takes every other child of <body> out of reach while the phone sheet is up,
 * so focus and screen readers stay in the chat. Returns the undo.
 */
function lockPage(root: HTMLElement | null): () => void {
  const changed: Element[] = [];
  for (const el of Array.from(document.body.children)) {
    if ((root && el.contains(root)) || el.hasAttribute("inert") || NOT_PAGE.has(el.tagName)) continue;
    el.setAttribute("inert", "");
    changed.push(el);
  }
  const overflow = document.body.style.overflow;
  document.body.style.overflow = "hidden";
  return () => {
    for (const el of changed) el.removeAttribute("inert");
    document.body.style.overflow = overflow;
  };
}

/**
 * The chat window: header, conversation, composer. One component for both
 * places it appears and both skins: inside `.fest` on dashboard pages, the
 * studio-console look everywhere else.
 */
export default function AssistantPanel({ mode, open = true, onClose, onUnread, onOffline, onReady }: AssistantPanelProps) {
  const floating = mode === "floating";
  const t = useTranslations("assistant");
  const locale = useLocale();
  // Without the language prefix: the skin, the suggestions and the page sent as context use site-map paths.
  const pathname = usePathname() ?? "/";
  const router = useRouter();
  const fest = isDashboardPath(pathname);
  const skin = SKINS[fest ? "fest" : "studio"];
  const titleId = useId();

  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const trackerRef = useRef<ReturnType<typeof createEventTracker> | null>(null);
  const pendingNav = useRef<string | null>(null);
  const callbacks = useRef({ onClose, onUnread, onOffline });
  useEffect(() => {
    callbacks.current = { onClose, onUnread, onOffline };
  });

  const [status, setStatus] = useState<AssistantStatus | null>(null);
  const [origin, setOrigin] = useState("");
  const [draft, setDraft] = useState("");
  const [sheet, setSheet] = useState(false);

  const isSheet = () => floating && !window.matchMedia(WIDE).matches;

  const chat = useAssistantChat({
    path: pathname,
    locale,
    onNavigate: (path) => {
      // The assistant names site-map paths; open the page in this page's language.
      const target = inLocale(locale, path);
      // Leaving /assistant unmounts this panel and would cut the answer off: go once it is complete.
      if (!floating) {
        pendingNav.current = target;
        return;
      }
      router.push(target);
      // On a phone the sheet covers the page it just opened: fold it back into the bubble.
      if (isSheet()) {
        callbacks.current.onClose?.();
        callbacks.current.onUnread?.();
      }
    },
    onEvent: (event) => {
      trackerRef.current ??= createEventTracker();
      const call = trackerRef.current(event);
      if (call) track(call.event, call.params);
    },
  });

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  // Asked on every open: whether the assistant is on, and whether the visitor is signed in.
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    fetch("/api/assistant/status", { cache: "no-store", signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: unknown) => {
        const next = parseStatus(body);
        if (!next) return;
        setStatus(next);
        if (!next.enabled) callbacks.current.onOffline?.();
      })
      .catch(() => {
        // Unknown: the chat route says what is wrong if the visitor writes.
      });
    return () => controller.abort();
  }, [open]);

  const offline = status?.enabled === false;

  useEffect(() => {
    if (floating && open) (inputRef.current ?? closeRef.current)?.focus({ preventScroll: true });
  }, [floating, open, offline]);

  // After the focus move above, so the bubble that had focus can go.
  useEffect(() => {
    onReady?.();
  }, [onReady]);

  // An answer that finishes while the panel is closed leaves a dot on the bubble.
  const wasStreaming = useRef(false);
  useEffect(() => {
    if (wasStreaming.current && !chat.streaming && !open) callbacks.current.onUnread?.();
    wasStreaming.current = chat.streaming;
  }, [chat.streaming, open]);

  // Page mode: the answer is complete (and saved), so the page it asked for can open now.
  useEffect(() => {
    const target = pendingNav.current;
    if (chat.streaming || !target) return;
    pendingNav.current = null;
    router.push(target);
  }, [chat.streaming, router]);

  // Phone sheet: modal, page scroll locked, height bound to the visual viewport (keyboard).
  useEffect(() => {
    if (!floating || !open) return;
    const wide = window.matchMedia(WIDE);
    const vv = window.visualViewport;
    const el = rootRef.current;
    let release: (() => void) | null = null;
    const syncViewport = () => {
      if (!vv || !el) return;
      el.style.setProperty("--assistant-vvh", `${vv.height}px`);
      el.style.setProperty("--assistant-vvtop", `${vv.offsetTop}px`);
    };
    const syncMode = () => {
      release?.();
      release = wide.matches ? null : lockPage(el);
      setSheet(!wide.matches);
    };
    syncViewport();
    syncMode();
    vv?.addEventListener("resize", syncViewport);
    vv?.addEventListener("scroll", syncViewport);
    wide.addEventListener("change", syncMode);
    return () => {
      vv?.removeEventListener("resize", syncViewport);
      vv?.removeEventListener("scroll", syncViewport);
      wide.removeEventListener("change", syncMode);
      release?.();
    };
  }, [floating, open]);

  // The composer grows with its text up to its max height, then scrolls.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + (el.offsetHeight - el.clientHeight)}px`;
  }, [draft]);

  const submit = (text: string) => {
    if (chat.streaming || !text.trim()) return;
    chat.send(text);
    track("assistant_message_sent", { location: fest ? "dashboard" : "site", mode });
    setDraft("");
  };

  // A page the stopped or discarded answer asked for must not open once streaming ends.
  const stop = () => {
    pendingNav.current = null;
    chat.stop();
  };

  const newChat = () => {
    pendingNav.current = null;
    chat.reset();
    setDraft("");
    inputRef.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Escape" || !floating || e.nativeEvent.isComposing) return;
    e.stopPropagation();
    onClose?.();
  };

  const onComposerKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    submit(draft);
  };

  const onLinkNavigate = () => {
    if (isSheet()) callbacks.current.onClose?.();
  };

  const hasChat = chat.messages.length > 0 || chat.error !== null || chat.streaming;
  const suggestions = suggestionsFor(pathname, status ? status.signedIn : null);

  const empty = (
    <div className="mt-auto flex flex-col gap-4">
      {/* On /assistant the page's own heading and lede already say this. */}
      {floating ? (
        <div>
          <p className={cx("text-[17px] font-semibold leading-snug", !fest && "font-display tracking-tight")}>{t("emptyTitle")}</p>
          <p className={cx("mt-1 max-w-[46ch] text-sm leading-relaxed", skin.muted)}>{t("emptyHint")}</p>
        </div>
      ) : null}
      <ul aria-label={t("suggestionsLabel")} className="flex flex-wrap gap-2">
        {suggestions.map((id) => (
          <li key={id}>
            {id === "signIn" ? (
              <SignInButton path={pathname} skin={skin} />
            ) : (
              <button type="button" onClick={() => submit(t(`suggestions.${id}`))} className={cx("cursor-pointer px-3 py-1.5 text-left text-[13.5px] transition-colors", skin.suggestion)}>
                {t(`suggestions.${id}`)}
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );

  return (
    <div className={cx("contents", fest && cx("fest", publicSans.variable, anybody.variable))}>
      <div
        ref={rootRef}
        role={floating ? "dialog" : "region"}
        aria-labelledby={titleId}
        aria-modal={floating && sheet ? true : undefined}
        hidden={floating && !open}
        inert={floating && !open}
        data-compact={offline || undefined}
        onKeyDown={onKeyDown}
        className={cx(
          "flex flex-col overflow-hidden",
          skin.frame,
          floating ? cx("assistant-sheet", skin.floating) : cx("h-[min(38rem,calc(100dvh_-_var(--header-h)_-_15rem))] min-h-[26rem]", skin.page),
        )}
      >
        <header className={cx("flex h-14 shrink-0 items-center gap-1 pl-4 pr-2", skin.header)}>
          <h2 id={titleId} className={cx("min-w-0 flex-1 truncate", skin.title)}>
            {t("title")}
          </h2>
          {!offline ? (
            <button type="button" onClick={newChat} disabled={!hasChat} className={cx("h-9 cursor-pointer px-3 transition-colors", skin.textButton)}>
              {t("newChat")}
            </button>
          ) : null}
          {floating ? (
            <button
              ref={closeRef}
              type="button"
              onClick={onClose}
              aria-label={t("closeLabel")}
              title={t("closeLabel")}
              className={cx("inline-flex size-10 cursor-pointer items-center justify-center transition-colors", skin.iconButton)}
            >
              <X aria-hidden className="size-[18px]" />
            </button>
          ) : null}
        </header>

        {offline ? (
          <div className="flex flex-1 flex-col justify-end gap-2 px-4 py-5">
            <p className={cx("text-[15px] leading-relaxed", skin.muted)}>{t("offline")}</p>
            <Link href="/commands" onClick={onLinkNavigate} className={cx("self-start text-sm", skin.link)}>
              {t("offlineLink")}
            </Link>
          </div>
        ) : (
          <MessageList
            messages={chat.messages}
            streaming={chat.streaming}
            error={chat.error}
            skin={skin}
            origin={origin}
            path={pathname}
            active={open}
            empty={empty}
            onRetry={chat.retry}
            onConfirm={(m, c) => {
              track("assistant_confirm", { result: "confirmed" });
              void chat.confirm(m, c);
            }}
            onCancel={(m, c) => {
              track("assistant_confirm", { result: "cancelled" });
              chat.cancel(m, c);
            }}
            onLinkNavigate={onLinkNavigate}
          />
        )}

        {!offline ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submit(draft);
            }}
            className={cx("shrink-0 px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] pt-3", skin.composer)}
          >
            <div className="flex items-end gap-2">
              <textarea
                ref={inputRef}
                rows={1}
                value={draft}
                maxLength={MAX_USER_CHARS}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={onComposerKey}
                placeholder={t("placeholder")}
                aria-label={t("composerLabel")}
                enterKeyHint="send"
                className={cx("assistant-field block max-h-40 min-h-11 w-full resize-none px-3 py-2.5 text-base leading-snug transition-colors md:text-[15px]", skin.field)}
              />
              {chat.streaming ? (
                <button
                  type="button"
                  onClick={stop}
                  aria-label={t("stop")}
                  title={t("stop")}
                  className={cx("inline-flex size-11 shrink-0 cursor-pointer items-center justify-center transition-colors", skin.secondary)}
                >
                  <Square aria-hidden className="size-3.5 fill-current" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!draft.trim()}
                  aria-label={t("send")}
                  title={t("send")}
                  className={cx("inline-flex size-11 shrink-0 cursor-pointer items-center justify-center transition-colors disabled:cursor-default", skin.primary)}
                >
                  <ArrowUp aria-hidden strokeWidth={2.25} className="size-[18px]" />
                </button>
              )}
            </div>
            <div className="mt-2 flex items-baseline gap-3 px-0.5 text-[11.5px] leading-snug">
              <p className={cx("flex-1", skin.faint)}>{t("footerNote")}</p>
              {draft.length >= COUNT_FROM ? (
                <span className={cx("tabular-nums", draft.length >= MAX_USER_CHARS ? skin.error : skin.faint)}>
                  {draft.length}/{MAX_USER_CHARS}
                </span>
              ) : null}
            </div>
          </form>
        ) : null}
      </div>
    </div>
  );
}
