"use client";

/**
 * Connected accounts on the profile page: one ruled row per provider
 * (Spotify, YouTube, and Last.fm once it is configured). Connect is a plain
 * link into the provider's flow (row.path: /api/connect/<p>, /api/lastfm);
 * Disconnect asks once, sends DELETE to the same path, then refreshes the
 * server-rendered rows. The callback lands back here with ?connected=<p> or
 * ?connectError=<code>&provider=<p>, shown once as a notice above the rows.
 */
import { AlertTriangle, ArrowUpRight, Check, Unlink } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { FaLastfm, FaSpotify, FaYoutube } from "react-icons/fa";
import { useRouter } from "@/i18n/navigation";
import type { ConnectErrorCode, ConnectionView } from "@/lib/connections";
import { SUPPORT_INVITE_URL } from "../../../../../shared/links";
import { useToast } from "../Toast";
import { Button, cx } from "../ui";
import { btn, textLink } from "./styles";

export type ConnectNotice =
  | { kind: "connected"; provider: string }
  | { kind: "error"; code: ConnectErrorCode; provider: string | null };

const GLYPH: Record<string, typeof FaSpotify> = { spotify: FaSpotify, youtube: FaYoutube, lastfm: FaLastfm };

const LABEL: Record<string, string> = { spotify: "Spotify", youtube: "YouTube", lastfm: "Last.fm" };

/** Where a user removes Bypass from the provider's side, to force a fresh consent. Names: account.connections.appPages.<p>. */
const APP_PERMISSIONS: Record<string, { href: string; name: "spotify" | "youtube" }> = {
  spotify: { href: "https://www.spotify.com/account/apps/", name: "spotify" },
  youtube: { href: "https://myaccount.google.com/permissions", name: "youtube" },
};

const cmd = (chunks: React.ReactNode) => <code className="[font-family:inherit] font-semibold text-ink">{chunks}</code>;

const support = (chunks: React.ReactNode) => (
  <a href={SUPPORT_INVITE_URL} target="_blank" rel="noreferrer" className={textLink}>
    {chunks}
  </a>
);

function NoticeText({ notice }: { notice: ConnectNotice }) {
  const t = useTranslations("account.connections");
  const name = notice.provider ? (LABEL[notice.provider] ?? t("theProvider")) : t("theProvider");
  if (notice.kind === "connected") {
    return <>{t.rich(notice.provider === "lastfm" ? "notice.connectedLastfm" : "notice.connected", { name, cmd })}</>;
  }
  switch (notice.code) {
    case "denied":
      return <>{t("notice.denied", { name })}</>;
    case "not_allowlisted":
      return <>{t.rich("notice.notAllowlisted", { support })}</>;
    case "no_refresh_token": {
      const page = notice.provider ? APP_PERMISSIONS[notice.provider] : undefined;
      return (
        <>
          {t.rich("notice.noRefreshToken", {
            name,
            pageName: page ? t(`appPages.${page.name}`) : t("appPages.fallback"),
            page: (chunks) =>
              page ? (
                <a href={page.href} target="_blank" rel="noreferrer" className={textLink}>
                  {chunks}
                </a>
              ) : (
                chunks
              ),
          })}
        </>
      );
    }
    case "state":
      return <>{t("notice.state")}</>;
    case "not_configured":
      return <>{t("notice.notConfigured", { name })}</>;
    default:
      return <>{t.rich("notice.failed", { name, support })}</>;
  }
}

export function Connections({
  connections,
  notice: initialNotice,
  demo = false,
}: {
  /** Null when the rows couldn't be read. */
  connections: ConnectionView[] | null;
  notice: ConnectNotice | null;
  demo?: boolean;
}) {
  const t = useTranslations("account.connections");
  const router = useRouter();
  const toast = useToast();
  const [notice, setNotice] = useState(initialNotice);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  /** Disconnected here; shown as such until the refreshed rows arrive. */
  const [removed, setRemoved] = useState<string[]>([]);

  // Show the callback's outcome once: drop the query so a reload doesn't repeat it.
  useEffect(() => {
    if (initialNotice) window.history.replaceState(null, "", `${window.location.pathname}${window.location.hash}`);
  }, [initialNotice]);

  const disconnect = async (row: ConnectionView) => {
    if (demo) {
      toast.push({ tone: "info", title: t("demoTitle"), detail: t("demoNothingSent") });
      setConfirming(null);
      return;
    }
    setPending(row.provider);
    try {
      const res = await fetch(row.path, { method: "DELETE" });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || t("disconnectFailedStatus", { status: res.status }));
      }
      setConfirming(null);
      setNotice(null);
      setRemoved((r) => [...r, row.provider]);
      toast.push({ title: t("disconnected", { label: row.label }) });
      router.refresh();
    } catch (e) {
      toast.push({ tone: "error", title: t("disconnectFailed", { label: row.label }), detail: e instanceof Error ? e.message : undefined });
    } finally {
      setPending(null);
    }
  };

  const rows = connections?.map((row) =>
    removed.includes(row.provider) ? { provider: row.provider, label: row.label, available: row.available, path: row.path, connected: false } : row,
  );

  return (
    <section id="connections" aria-labelledby="connections-h" className="mt-16 scroll-mt-24">
      <h2 id="connections-h" className="bill text-[32px]">
        {t("title")}
      </h2>
      <p className="mt-1 max-w-[60ch] text-[15px] text-ink-2">{t.rich("lede", { cmd })}</p>

      {notice ? (
        <div
          role={notice.kind === "error" ? "alert" : "status"}
          className={cx(
            "mt-4 flex gap-3 rounded-[4px] border bg-paper px-3.5 py-3 text-[14px] leading-snug text-ink",
            notice.kind === "error" ? "border-now" : "border-ink",
          )}
        >
          {notice.kind === "error" ? (
            <AlertTriangle size={18} className="mt-px shrink-0 text-now" aria-hidden />
          ) : (
            <Check size={18} className="mt-px shrink-0" aria-hidden />
          )}
          <p className="min-w-0 flex-1">
            <NoticeText notice={notice} />
          </p>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label={t("dismiss")}
            className="-mr-1 self-start p-1 text-ink-3 transition-colors hover:text-ink"
          >
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
              <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.6" />
            </svg>
          </button>
        </div>
      ) : null}

      {rows ? (
        <ul className="mt-3 border-b border-rule" aria-label={t("listLabel")}>
          {rows.map((row) => (
            <ConnectionRow
              key={row.provider}
              row={row}
              demo={demo}
              busy={pending === row.provider}
              confirming={confirming === row.provider}
              onAskDisconnect={() => setConfirming(row.provider)}
              onCancelDisconnect={() => setConfirming(null)}
              onDisconnect={() => void disconnect(row)}
              onDemoConnect={() => toast.push({ tone: "info", title: t("demoTitle"), detail: t("demoSignIn") })}
            />
          ))}
        </ul>
      ) : (
        <p className="mt-3 border-t-2 border-ink pt-4 text-[15px] text-ink-2">{t("unreadable")}</p>
      )}
    </section>
  );
}

function ConnectionRow({
  row,
  demo,
  busy,
  confirming,
  onAskDisconnect,
  onCancelDisconnect,
  onDisconnect,
  onDemoConnect,
}: {
  row: ConnectionView;
  demo: boolean;
  busy: boolean;
  confirming: boolean;
  onAskDisconnect: () => void;
  onCancelDisconnect: () => void;
  onDisconnect: () => void;
  onDemoConnect: () => void;
}) {
  const t = useTranslations("account.connections");
  const format = useFormatter();
  const Glyph = GLYPH[row.provider];
  const status = row.connected
    ? null
    : row.available
      ? t("notConnected")
      : t("notConfiguredLong");
  const strong = (chunks: React.ReactNode) => <span className="font-semibold text-ink">{chunks}</span>;

  return (
    <li className="border-t border-rule first:border-t-2 first:border-ink">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-2 py-3.5">
        {row.connected && row.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={row.avatarUrl}
            alt=""
            width={44}
            height={44}
            referrerPolicy="no-referrer"
            className="h-11 w-11 shrink-0 rounded-[4px] border border-ink/20 object-cover"
          />
        ) : (
          <span
            aria-hidden
            className={cx(
              "flex h-11 w-11 shrink-0 items-center justify-center rounded-[4px]",
              row.available || row.connected ? "bg-ink text-stock" : "border-[1.5px] border-dashed border-[#8a8378] text-ink-3",
            )}
          >
            {Glyph ? <Glyph size={22} /> : null}
          </span>
        )}

        <div className="min-w-0 flex-1 basis-48">
          <p className="text-[16px] font-semibold">{row.label}</p>
          <p className="mt-0.5 flex min-w-0 items-center gap-2 text-[14px] text-ink-2">
            <span
              aria-hidden
              className={cx(
                "h-2.5 w-2.5 shrink-0 rounded-full",
                row.connected ? "bg-ink" : "border-[1.5px] border-dashed",
                !row.connected && (row.available ? "border-ink-3" : "border-[#8a8378]"),
              )}
            />
            {row.connected && row.broken ? (
              <span className="min-w-0">{t.rich("lastfmBroken", { name: row.displayName ?? "", b: strong })}</span>
            ) : row.connected ? (
              <span className="min-w-0 truncate">
                {t.rich(row.paused ? "connectedPaused" : "connectedAs", { name: row.displayName ?? "", b: strong })}
                {row.connectedAt ? (
                  <span className="text-ink-3">
                    {" · "}
                    {t("since", {
                      // UTC, so the server and client render the same day and hydration never disagrees.
                      date: format.dateTime(new Date(row.connectedAt), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }),
                    })}
                  </span>
                ) : null}
              </span>
            ) : (
              <span>{status}</span>
            )}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {row.connected && row.broken && !demo ? (
            // A full navigation into the provider's flow, never a client-side route.
            <a href={row.path} className={btn("ink", "sm")}>
              {t("reconnect")} <ArrowUpRight size={14} aria-hidden />
            </a>
          ) : null}
          {row.connected ? (
            <Button size="sm" variant="outline" disabled={busy || confirming} onClick={onAskDisconnect}>
              <Unlink size={14} aria-hidden /> {t("disconnect")}
            </Button>
          ) : !row.available ? (
            <Button size="sm" variant="outline" disabled title={t("notConfiguredTitle", { label: row.label })}>
              {t("notConfigured")}
            </Button>
          ) : demo ? (
            <Button size="sm" variant="ink" onClick={onDemoConnect}>
              {t("connect")} <ArrowUpRight size={14} aria-hidden />
            </Button>
          ) : (
            // A full navigation into the provider's flow, never a client-side route.
            <a href={row.path} className={btn("ink", "sm")}>
              {t("connect")} <ArrowUpRight size={14} aria-hidden />
            </a>
          )}
        </div>
      </div>

      {confirming ? (
        <div className="mx-2 mb-3.5 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[4px] border border-now bg-paper px-3.5 py-2.5">
          <p className="min-w-0 flex-1 text-[14px]">
            {t.rich(row.provider === "lastfm" ? "confirmLastfm" : "confirm", {
              name: row.displayName ?? row.label,
              b: (chunks) => <strong>{chunks}</strong>,
              cmd,
            })}
          </p>
          <div className="flex gap-2">
            <Button variant="danger" size="sm" busy={busy} onClick={onDisconnect}>
              {t("disconnect")}
            </Button>
            <Button variant="ghost" size="sm" autoFocus disabled={busy} onClick={onCancelDisconnect}>
              {t("keep")}
            </Button>
          </div>
        </div>
      ) : null}
    </li>
  );
}
