"use client";

import { track } from "@/lib/analytics/track";
import { ArrowUp, ImagePlus, MessagesSquare, Square, X } from "lucide-react";
import { Link, usePathname } from "@/i18n/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { MAX_IMAGES_PER_MESSAGE } from "../../lib/assistant/images";
import { MAX_USER_CHARS } from "../../lib/assistant/validate";
import { ChatList } from "./ChatList";
import { AttachmentStrip } from "./Images";
import { MessageList, SignInButton } from "./MessageList";
import { inLocale } from "./localePath";
import { IMAGE_ACCEPT } from "./prepareImage";
import { SKIN as skin } from "./skin";
import { isDashboardPath, suggestionsFor } from "./suggestions";
import { useAssistantChat } from "./useAssistantChat";
import { filesOf, useAttachments } from "./useAttachments";
import { createEventTracker, parseStatus, type AssistantStatus } from "./widget";

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

/** Same breakpoint as the card/sheet switch in globals.css (`.assistant-sheet`). */
const WIDE = "(min-width: 48rem)";

/** The status check gives up after this long; what the browser has is shown either way. */
const STATUS_TIMEOUT_MS = 10_000;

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
 * The chat window: header, the visitor's chats, conversation, composer. The
 * list of chats takes the conversation's place while it is open; on the
 * /assistant page, from tablet width up, it stands beside it. One component for both
 * places it appears (floating, and the /assistant page), printed on the bill
 * everywhere; its faces come from the root layout's <html> variables.
 */
export default function AssistantPanel({ mode, open = true, onClose, onUnread, onOffline, onReady }: AssistantPanelProps) {
  const floating = mode === "floating";
  const t = useTranslations("assistant");
  const locale = useLocale();
  // Without the language prefix: the skin, the suggestions and the page sent as context use site-map paths.
  const pathname = usePathname() ?? "/";
  const router = useRouter();
  const onDashboard = isDashboardPath(pathname);
  const titleId = useId();
  const listId = useId();

  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const listButtonRef = useRef<HTMLButtonElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const trackerRef = useRef<ReturnType<typeof createEventTracker> | null>(null);
  const pendingNav = useRef<string | null>(null);
  const callbacks = useRef({ onClose, onUnread, onOffline });
  useEffect(() => {
    callbacks.current = { onClose, onUnread, onOffline };
  });

  const [status, setStatus] = useState<AssistantStatus | null>(null);
  const [origin, setOrigin] = useState("");
  const [draft, setDraft] = useState("");
  const attachments = useAttachments();
  const [dropping, setDropping] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  const isSheet = () => floating && !window.matchMedia(WIDE).matches;

  const chat = useAssistantChat({
    path: pathname,
    locale,
    onNavigate: (path) => {
      // The assistant names site-map paths; open the page in this page's language.
      const target = inLocale(locale, path);
      // Leaving /assistant takes the chat off the screen: go once the answer is complete.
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

  // Asked on every open: whether the assistant is on, and who is signed in (whose chats to show).
  const { setAccount, sync } = chat;
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    let gone = false;
    const timer = setTimeout(() => controller.abort(), STATUS_TIMEOUT_MS);
    fetch("/api/assistant/status", { cache: "no-store", signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: unknown) => {
        const next = parseStatus(body);
        if (!next) return sync();
        setStatus(next);
        setAccount(next.account ?? null);
        if (!next.enabled) callbacks.current.onOffline?.();
      })
      .catch(() => {
        // Unknown: the chat route says what is wrong if the visitor writes, and the account's chats say if they cannot load.
        if (!gone) sync();
      })
      .finally(() => clearTimeout(timer));
    return () => {
      gone = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, setAccount, sync]);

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

  // The question needs the chat's earlier messages, which are still in the account.
  const waiting = chat.loading || chat.loadFailed;

  const images = attachments.items;
  const canSend = !waiting && !attachments.preparing && (draft.trim() !== "" || images.length > 0);

  const submit = (text: string) => {
    // An image on its own asks the obvious question, in the page's language and in sight.
    const question = text.trim() || (images.length ? t("images.question", { count: images.length }) : "");
    if (chat.streaming || waiting || attachments.preparing || !question) return;
    chat.send(question, images);
    attachments.clear();
    track("assistant_message_sent", { location: onDashboard ? "dashboard" : "site", mode });
    setDraft("");
  };

  const attach = async (files: File[]) => {
    if (files.length === 0) return;
    const added = await attachments.add(files);
    if (added > 0) setAnnouncement(t("images.added", { count: added }));
  };

  // Anywhere on the window; without this the browser would open a dropped file in place of the page.
  const dropZone = {
    onDragOver: (e: DragEvent) => {
      if (offline || !e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      setDropping(true);
    },
    onDragLeave: (e: DragEvent<HTMLElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
    },
    onDrop: (e: DragEvent) => {
      if (offline || !e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      setDropping(false);
      showConversation();
      void attach(filesOf(e.dataTransfer));
    },
  };

  // A page the stopped or discarded answer asked for must not open once streaming ends.
  const stop = () => {
    pendingNav.current = null;
    chat.stop();
  };

  // Where the focus goes once the conversation is back in the list's place.
  const focusAfterList = useRef<"composer" | "button" | null>(null);
  useEffect(() => {
    const target = focusAfterList.current;
    if (!target || listOpen) return;
    focusAfterList.current = null;
    (target === "composer" ? inputRef : listButtonRef).current?.focus();
  });

  /** Shows the conversation; on a touch screen the composer is not focused, so the keyboard does not cover it. */
  const showConversation = (focus: "composer" | "button" = "composer") => {
    const touch = window.matchMedia("(pointer: coarse)").matches;
    focusAfterList.current = focus === "composer" && touch && listOpen ? "button" : focus;
    setListOpen(false);
  };

  const newChat = () => {
    pendingNav.current = null;
    chat.newChat();
    setDraft("");
    attachments.clear();
    focusAfterList.current = "composer";
    setListOpen(false);
  };

  const openChat = (id: string) => {
    pendingNav.current = null;
    chat.openChat(id);
    setAnnouncement(t("chats.opened", { title: chat.chats.find((c) => c.id === id)?.title ?? "" }));
    showConversation();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
    if (listOpen) {
      e.stopPropagation();
      showConversation("button");
    } else if (floating) {
      e.stopPropagation();
      onClose?.();
    }
  };

  const onComposerKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    submit(draft);
  };

  const onLinkNavigate = () => {
    if (isSheet()) callbacks.current.onClose?.();
  };

  const hasChat = chat.messages.length > 0 || chat.error !== null || chat.streaming || waiting;
  const suggestions = suggestionsFor(pathname, status ? status.signedIn : null);

  const empty = (
    <div className="mt-auto flex flex-col gap-4">
      {/* On /assistant the page's own heading and lede already say this. */}
      {floating ? (
        <div>
          <p className="text-[17px] font-semibold leading-snug">{t("emptyTitle")}</p>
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
    <div className="contents fest">
      <div
        ref={rootRef}
        role={floating ? "dialog" : "region"}
        aria-labelledby={titleId}
        aria-modal={floating && sheet ? true : undefined}
        hidden={floating && !open}
        inert={floating && !open}
        data-compact={offline || undefined}
        onKeyDown={onKeyDown}
        {...dropZone}
        className={cx(
          "flex flex-col overflow-hidden",
          skin.frame,
          floating ? cx("assistant-sheet", skin.floating) : cx("h-[min(38rem,calc(100dvh_-_var(--header-h)_-_15rem))] min-h-[26rem]", skin.page),
        )}
      >
        <p aria-live="polite" className="sr-only">
          {announcement}
        </p>
        <header className={cx("flex h-14 shrink-0 items-center gap-1.5 ps-2 pe-2", offline && "ps-4", !floating && "md:ps-4", skin.header)}>
          {!offline ? (
            <button
              ref={listButtonRef}
              type="button"
              onClick={() => (listOpen ? showConversation("button") : setListOpen(true))}
              aria-expanded={listOpen}
              aria-controls={listId}
              aria-label={t("chats.title")}
              title={t("chats.title")}
              className={cx("inline-flex size-10 shrink-0 cursor-pointer items-center justify-center transition-colors", listOpen && "bg-ink/[0.06]", !floating && "md:hidden", skin.iconButton)}
            >
              <MessagesSquare aria-hidden className="size-[18px]" />
            </button>
          ) : null}
          <h2 id={titleId} className={cx("line-clamp-2 min-w-0 flex-1", skin.title)}>
            {t("title")}
          </h2>
          {!offline ? (
            <button type="button" onClick={newChat} disabled={!hasChat} className={cx("h-9 shrink-0 cursor-pointer whitespace-nowrap px-3 transition-colors", skin.textButton)}>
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
          <div className="flex min-h-0 flex-1">
            <ChatList
              id={listId}
              state={chat}
              skin={skin}
              active={open && (listOpen || !floating)}
              className={cx(listOpen ? "flex min-w-0 flex-1" : "hidden", !floating && "md:flex md:w-64 md:flex-none md:border-e md:border-rule")}
              onOpen={openChat}
              onRename={chat.renameChat}
              onRemove={(id) => {
                if (id === chat.currentId) pendingNav.current = null;
                chat.removeChat(id);
                setAnnouncement(t("chats.deleted"));
              }}
              onRemoveAll={async () => {
                const ok = await chat.removeAllChats();
                if (ok) setAnnouncement(t("chats.deleted"));
                return ok;
              }}
              onEmptied={() => showConversation()}
            />
            <div className={cx("min-w-0 flex-1 flex-col", listOpen ? cx("hidden", !floating && "md:flex") : "flex")}>
              <MessageList
                key={chat.currentId}
                messages={chat.messages}
                loading={chat.loading}
                loadFailed={chat.loadFailed}
                imageNotKept={chat.imageNotKept}
                loadImage={chat.loadImage}
                onReload={chat.reload}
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
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  submit(draft);
                }}
                className={cx("shrink-0 px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] pt-3", dropping && "bg-stock-deep", skin.composer)}
              >
                {dropping ? <p className="mb-2 text-sm font-semibold">{t("images.drop")}</p> : null}
                <AttachmentStrip
                  attachments={attachments}
                  skin={skin}
                  onRemove={(id) => {
                    attachments.remove(id);
                    inputRef.current?.focus();
                  }}
                />
                <div className="flex items-end gap-2">
                  <textarea
                    ref={inputRef}
                    rows={1}
                    value={draft}
                    maxLength={MAX_USER_CHARS}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={onComposerKey}
                    onPaste={(e) => {
                      const files = filesOf(e.clipboardData);
                      // Text copied from a document can bring a picture of itself along: the text wins.
                      if (files.length === 0 || e.clipboardData.types.includes("text/plain")) return;
                      e.preventDefault();
                      void attach(files);
                    }}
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
                      disabled={!canSend}
                      aria-label={t("send")}
                      title={t("send")}
                      className={cx("inline-flex size-11 shrink-0 cursor-pointer items-center justify-center transition-colors disabled:cursor-default", skin.primary)}
                    >
                      <ArrowUp aria-hidden strokeWidth={2.25} className="size-[18px]" />
                    </button>
                  )}
                </div>
                <div className="mt-1.5 flex items-center gap-2 pe-0.5 text-[11.5px] leading-snug">
                  <input
                    ref={fileRef}
                    type="file"
                    accept={IMAGE_ACCEPT}
                    multiple
                    hidden
                    onChange={(e) => {
                      void attach([...(e.target.files ?? [])]);
                      // The same file can be picked again after it was removed.
                      e.target.value = "";
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    disabled={images.length >= MAX_IMAGES_PER_MESSAGE}
                    aria-label={t("images.attach")}
                    title={t("images.attachHint", { max: MAX_IMAGES_PER_MESSAGE })}
                    className={cx("inline-flex size-10 shrink-0 cursor-pointer items-center justify-center transition-colors disabled:cursor-default disabled:opacity-40", skin.iconButton)}
                  >
                    <ImagePlus aria-hidden className="size-[18px]" />
                  </button>
                  <p className={cx("flex-1", skin.faint)}>{t("footerNote")}</p>
                  {draft.length >= COUNT_FROM ? (
                    <span className={cx("tabular-nums", draft.length >= MAX_USER_CHARS ? skin.error : skin.faint)}>
                      {draft.length}/{MAX_USER_CHARS}
                    </span>
                  ) : null}
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
