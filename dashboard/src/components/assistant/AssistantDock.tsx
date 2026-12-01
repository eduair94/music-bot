"use client";

/**
 * The bubble and its panel. Loaded by AssistantBubble once the browser is
 * idle and kept mounted from then on (it lives under the root layout), so a
 * conversation, and an answer still arriving, survives moving between the
 * landing and the dashboard. The panel's code loads on the first open and
 * then stays mounted, hidden while closed: the chat hook aborts its turn on
 * unmount.
 */

import { track } from "@/lib/analytics/track";
import { MessageSquare } from "lucide-react";
import { usePathname } from "@/i18n/navigation";
import { useTranslations } from "next-intl";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { isDashboardPath } from "./suggestions";
import { isBubbleHidden, OFFLINE_KEY } from "./widget";
import { failedModule } from "./WidgetBoundary";

const loadPanel = () => import("./AssistantPanel");

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

/**
 * The bubble's two looks (the panel's live in skin.ts, which the bubble does not
 * load): a quiet console key on public pages, an ink button on the fest bill.
 */
const LOOK = {
  studio: {
    bubble: "rounded-full border border-line-strong bg-panel-raised text-cream shadow-[0_10px_30px_-10px_rgb(0_0_0/0.75)] hover:border-amber/60",
    dot: "bg-amber ring-2 ring-panel-raised",
  },
  fest: {
    bubble: "rounded-[4px] bg-ink text-stock shadow-[0_10px_28px_-14px_rgb(21_21_21/0.45)] hover:bg-ink-2",
    dot: "bg-paper ring-2 ring-ink",
  },
} as const;

// Nothing while the code arrives: the bubble stays up (busy) until the panel reports it is ready.
// A chunk that fails to load (e.g. gone after a deploy) throws at render into AssistantBubble's WidgetBoundary.
const AssistantPanel = dynamic(() => loadPanel().catch(failedModule), { ssr: false, loading: () => null });

/** Warms the panel's chunk on hover or focus; a failure here is retried, and reported, by the real load. */
const prefetchPanel = () => {
  loadPanel().catch(() => {});
};

function readOffline(): boolean {
  try {
    return window.sessionStorage.getItem(OFFLINE_KEY) === "1";
  } catch {
    return false;
  }
}

/** `openRequest`: AssistantBubble's count of ASSISTANT_OPEN_EVENTs; each new value opens the panel. */
export default function AssistantDock({ openRequest = 0 }: { openRequest?: number }) {
  const t = useTranslations("assistant");
  // Without the language prefix, so /es/servers is a dashboard page too.
  const pathname = usePathname() ?? "/";
  const [offline, setOffline] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(false);
  const [panelReady, setPanelReady] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);

  const hidden = isBubbleHidden(pathname);
  const fest = isDashboardPath(pathname);
  const look = LOOK[fest ? "fest" : "studio"];

  useEffect(() => {
    setOffline(readOffline());
  }, []);

  // Pages without the bubble also close the panel (and unmount it below).
  useEffect(() => {
    if (hidden) setOpen(false);
  }, [hidden]);

  // Esc or Close hands focus back to the bubble.
  useEffect(() => {
    if (open || !refocus.current) return;
    refocus.current = false;
    buttonRef.current?.focus();
  }, [open]);

  const show = useCallback(() => {
    setLoaded(true);
    setOpen(true);
    setUnread(false);
    track("assistant_open", { location: fest ? "dashboard" : "site" });
  }, [fest]);

  // Opened from elsewhere (a tour's last step): once per request, including one made before this mounted.
  const handledRequest = useRef(0);
  useEffect(() => {
    if (openRequest === handledRequest.current) return;
    handledRequest.current = openRequest;
    if (!hidden) show();
  }, [openRequest, hidden, show]);

  const close = useCallback(() => {
    refocus.current = true;
    setOpen(false);
  }, []);

  const markUnread = useCallback(() => setUnread(true), []);
  const markReady = useCallback(() => setPanelReady(true), []);

  const markOffline = useCallback(() => {
    setOffline(true);
    try {
      window.sessionStorage.setItem(OFFLINE_KEY, "1");
    } catch {
      // Storage blocked: the bubble just comes back on the next page load.
    }
  }, []);

  if (hidden) return null;

  return (
    <>
      {(!open || !panelReady) && !offline ? (
        <button
          ref={buttonRef}
          type="button"
          onClick={show}
          onPointerEnter={prefetchPanel}
          onFocus={prefetchPanel}
          aria-haspopup="dialog"
          aria-busy={open || undefined}
          data-tour="assistant"
          aria-label={unread ? t("bubbleUnread") : t("bubbleLabel")}
          className={cx(
            "assistant-dock inline-flex h-12 min-w-12 cursor-pointer items-center justify-center gap-2 px-3.5 text-sm font-semibold transition-colors sm:pr-4",
            look.bubble,
          )}
        >
          <MessageSquare aria-hidden strokeWidth={2} className="size-5 shrink-0" />
          <span className="hidden sm:inline">{t("bubbleLabel")}</span>
          {unread ? <span aria-hidden className={cx("absolute right-0.5 top-0.5 size-2.5 rounded-full", look.dot)} /> : null}
        </button>
      ) : null}
      {loaded ? <AssistantPanel mode="floating" open={open} onClose={close} onUnread={markUnread} onOffline={markOffline} onReady={markReady} /> : null}
    </>
  );
}
