"use client";

/**
 * Private bots: the full Bypass player on a Discord bot the user created
 * (Premium). /api/user/bots lists, links by token (and starts it), and
 * /api/user/bots/[botId] starts, stops, restarts and unlinks.
 * The token field is a password input, is cleared after every attempt, and
 * is never shown back; the API never returns it either.
 */
import { ArrowRight, Bot, KeyRound, Play, Plus, RotateCw, Square, Unlink } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useCallback, useEffect, useId, useState } from "react";
import { Link } from "@/i18n/navigation";
import type { LinkedBotStatus } from "../../../../../shared/types";
import { useDashFormat } from "@/lib/dash/useFormat";
import { useToast } from "../Toast";
import { Button, cx, IconButton, TextInput } from "../ui";
import { PageHead } from "./PageHead";

interface LinkedBot {
  _id: string;
  botId: string;
  botUsername: string;
  botAvatar: string | null;
  status: LinkedBotStatus;
  lastStatusChange: string;
  lastError: string | null;
  totalGuilds: number;
  totalSongsPlayed: number;
  createdAt: string;
  /** Discord invite for this bot (the API adds it). */
  inviteUrl?: string;
}

interface BotsResponse {
  bots: LinkedBot[];
  tier: string;
  limit: number;
  count: number;
  canLinkMore: boolean;
}

type Action = "start" | "stop" | "restart";

/** Dot per status; the label is account.myBots.status.<status>. */
const STATUS_DOT: Record<LinkedBotStatus, string> = {
  online: "bg-stage-4",
  starting: "bg-stage-3 now-dot",
  error: "bg-now",
  offline: "border-[1.5px] border-dashed border-ink-3",
  stopped: "border-[1.5px] border-dashed border-ink-3",
};

/** Demo mode without a session: one linked bot, nothing is sent anywhere. */
const DEMO_DATA: BotsResponse = {
  tier: "basic",
  limit: 1,
  count: 1,
  canLinkMore: false,
  bots: [
    {
      _id: "demo-bot",
      botId: "100000000000000099",
      botUsername: "Night Owls Radio",
      botAvatar: null,
      status: "online",
      lastStatusChange: new Date(Date.now() - 3 * 3600_000).toISOString(),
      lastError: null,
      totalGuilds: 2,
      totalSongsPlayed: 418,
      createdAt: "2026-11-02T20:00:00Z",
      inviteUrl: "https://discord.com/oauth2/authorize?client_id=100000000000000099&scope=bot+applications.commands",
    },
  ],
};

async function readJson(res: Response): Promise<{ error?: string } & Record<string, unknown>> {
  try {
    return await res.json();
  } catch {
    return {};
  }
}

export function MyBots({ demo = false }: { demo?: boolean }) {
  const t = useTranslations("account.myBots");
  const toast = useToast();
  const [data, setData] = useState<BotsResponse | null>(demo ? DEMO_DATA : null);
  const [loading, setLoading] = useState(!demo);
  const [error, setError] = useState<string | null>(null);
  const [linking, setLinking] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  const fetchBots = useCallback(async () => {
    if (demo) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/user/bots", { cache: "no-store" });
      const body = await readJson(res);
      if (!res.ok) throw new Error(body.error || t("errors.loadStatus", { status: res.status }));
      setData(body as unknown as BotsResponse);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("errors.load"));
    } finally {
      setLoading(false);
    }
  }, [demo, t]);

  useEffect(() => {
    void fetchBots();
  }, [fetchBots]);

  // A bot that is starting turns online (or fails) within seconds: keep the row current until then.
  const starting = data?.bots.some((b) => b.status === "starting") ?? false;
  useEffect(() => {
    if (demo || !starting) return;
    const timer = setInterval(() => void fetchBots(), 4000);
    return () => clearInterval(timer);
  }, [demo, starting, fetchBots]);

  const act = async (bot: LinkedBot, action: Action) => {
    if (demo) {
      toast.push({ tone: "info", title: t("demo.title"), detail: t("demo.detail") });
      return;
    }
    setPending(`${bot.botId}-${action}`);
    try {
      const res = await fetch(`/api/user/bots/${bot.botId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const body = await readJson(res);
      if (!res.ok) throw new Error(body.error || t("errors.action", { action }));
      toast.push({ title: t("toast.action", { name: bot.botUsername, action }) });
      setTimeout(() => void fetchBots(), 1000);
    } catch (e) {
      toast.push({ tone: "error", title: t("toast.actionFailed", { name: bot.botUsername, action }), detail: e instanceof Error ? e.message : undefined });
    } finally {
      setPending(null);
    }
  };

  const unlink = async (bot: LinkedBot) => {
    if (demo) {
      toast.push({ tone: "info", title: t("demo.title"), detail: t("demo.detail") });
      setConfirming(null);
      return;
    }
    setPending(`${bot.botId}-delete`);
    try {
      const res = await fetch(`/api/user/bots/${bot.botId}`, { method: "DELETE" });
      if (!res.ok) throw new Error((await readJson(res)).error || t("errors.unlink"));
      setConfirming(null);
      toast.push({ title: t("toast.unlinked", { name: bot.botUsername }) });
      void fetchBots();
    } catch (e) {
      toast.push({ tone: "error", title: t("toast.unlinkFailed", { name: bot.botUsername }), detail: e instanceof Error ? e.message : undefined });
    } finally {
      setPending(null);
    }
  };

  const tier = t("tier", { tier: data?.tier ?? "free" });
  const locked = data !== null && data.limit === 0;
  const status = loading && !data
    ? t("statusLine.loading")
    : error && !data
      ? t("statusLine.failed")
      : data
        ? t("statusLine.summary", { count: data.count, limit: data.limit, plan: tier })
        : "";

  return (
    <>
      <PageHead
        title={t("title")}
        status={status}
        actions={
          <>
            <IconButton label={t("refresh")} className="border border-ink hover:bg-ink hover:text-stock" onClick={() => void fetchBots()} disabled={loading || demo}>
              <RotateCw size={16} className={cx(loading && "animate-spin")} />
            </IconButton>
            {!locked ? (
              <Button variant="ink" size="sm" disabled={!data?.canLinkMore || linking} onClick={() => setLinking(true)} title={data && !data.canLinkMore ? t("noSlots") : undefined}>
                <Plus size={14} /> {t("linkBot")}
              </Button>
            ) : null}
          </>
        }
      />

      <div className="grid gap-x-10 gap-y-10 px-4 pb-24 pt-6 sm:px-6 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-8">
          {linking && !demo ? (
            <LinkForm
              onCancel={() => setLinking(false)}
              onLinked={(name, isPublic) => {
                setLinking(false);
                toast.push({
                  title: t("toast.linked", { name }),
                  detail: isPublic ? t("toast.linkedPublic") : t("toast.linkedPrivate"),
                });
                void fetchBots();
              }}
            />
          ) : linking && demo ? (
            <p className="mb-5 rounded-[4px] border-[1.5px] border-dashed border-ink/40 px-4 py-3 text-[14px] text-ink-2">
              {t("demo.linkingOff")}{" "}
              <button type="button" className="font-semibold underline underline-offset-2" onClick={() => setLinking(false)}>
                {t("demo.close")}
              </button>
            </p>
          ) : null}

          {error && !data ? (
            <section className="py-4">
              <h2 className="bill text-[40px]">{t("loadError.title")}</h2>
              <p className="mt-3 max-w-[60ch] text-[15px] leading-relaxed text-ink-2">{t("loadError.body", { error })}</p>
              <Button variant="ink" className="mt-5" onClick={() => void fetchBots()}>
                <RotateCw size={16} /> {t("loadError.retry")}
              </Button>
            </section>
          ) : loading && !data ? (
            <div aria-busy="true" aria-label={t("loadingLabel")}>
              {[0, 1].map((i) => (
                <div key={i} className="flex items-center gap-4 border-t-2 border-ink/15 py-4">
                  <div className="h-12 w-12 animate-pulse rounded-[4px] bg-ink/10" />
                  <div className="h-7 w-48 animate-pulse rounded-[3px] bg-ink/10" />
                </div>
              ))}
            </div>
          ) : locked ? (
            <section className="rounded-[4px] border-[1.5px] border-dashed border-ink/45 p-5 sm:p-6">
              <h2 className="bill text-[34px]">{t("locked.title")}</h2>
              <p className="mt-2 max-w-[60ch] text-[15px] leading-relaxed text-ink-2">{t("locked.body", { plan: tier })}</p>
              <Link href="/premium" className="mt-4 inline-flex h-10 items-center gap-2 rounded-[4px] bg-ink px-4 text-sm font-semibold text-stock transition-colors hover:bg-ink-2">
                {t("locked.cta")} <ArrowRight size={16} aria-hidden />
              </Link>
            </section>
          ) : data && data.bots.length === 0 ? (
            !linking ? (
              <section className="rounded-[4px] border-[1.5px] border-dashed border-ink/45 p-5 sm:p-6">
                <h2 className="bill text-[34px]">{t("empty.title")}</h2>
                <p className="mt-2 max-w-[60ch] text-[15px] leading-relaxed text-ink-2">{t("empty.body")}</p>
                <Button variant="ink" className="mt-4" onClick={() => setLinking(true)}>
                  <Plus size={16} /> {t("linkBot")}
                </Button>
              </section>
            ) : null
          ) : data ? (
            <ul className="border-b border-rule" aria-label={t("listLabel")}>
              {data.bots.map((bot) => (
                <BotRow
                  key={bot.botId}
                  bot={bot}
                  pending={pending}
                  confirming={confirming === bot.botId}
                  onAction={(a) => void act(bot, a)}
                  onAskUnlink={() => setConfirming(bot.botId)}
                  onCancelUnlink={() => setConfirming(null)}
                  onUnlink={() => void unlink(bot)}
                />
              ))}
            </ul>
          ) : null}
        </div>

        <aside className="min-w-0 lg:col-span-4">
          <h2 className="bill text-[28px]">{t("howItWorks.title")}</h2>
          <ol className="mt-3 space-y-3 border-t-2 border-ink pt-4 text-[14px] leading-relaxed text-ink-2">
            <li>
              {t.rich("howItWorks.steps.portal", {
                link: (chunks) => (
                  <a href="https://discord.com/developers/applications" target="_blank" rel="noreferrer" className="font-semibold text-ink underline underline-offset-2">
                    {chunks}
                  </a>
                ),
              })}
            </li>
            <li>{t("howItWorks.steps.token")}</li>
            <li>{t("howItWorks.steps.private")}</li>
            <li>{t("howItWorks.steps.paste")}</li>
            <li>{t("howItWorks.steps.invite")}</li>
          </ol>
          <p className="mt-4 text-[13px] leading-relaxed text-ink-3">{t("howItWorks.warning")}</p>
        </aside>
      </div>
    </>
  );
}

function BotRow({
  bot,
  pending,
  confirming,
  onAction,
  onAskUnlink,
  onCancelUnlink,
  onUnlink,
}: {
  bot: LinkedBot;
  pending: string | null;
  confirming: boolean;
  onAction: (a: Action) => void;
  onAskUnlink: () => void;
  onCancelUnlink: () => void;
  onUnlink: () => void;
}) {
  const t = useTranslations("account.myBots");
  const fmt = useDashFormat();
  const format = useFormatter();
  const status: LinkedBotStatus = bot.status in STATUS_DOT ? bot.status : "offline";
  const running = bot.status === "online" || bot.status === "starting";
  const busy = pending?.startsWith(`${bot.botId}-`) ?? false;
  return (
    <li className="border-t-2 border-ink py-4">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        {bot.botAvatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={`https://cdn.discordapp.com/avatars/${bot.botId}/${bot.botAvatar}.png?size=96`}
            alt=""
            width={52}
            height={52}
            className="h-[52px] w-[52px] shrink-0 rounded-[4px] border border-ink/20"
          />
        ) : (
          <span aria-hidden className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-[4px] bg-ink text-stock">
            <Bot size={24} />
          </span>
        )}
        <div className="min-w-0 flex-1 basis-48">
          <p className="bill truncate text-[30px] leading-[0.95]">{bot.botUsername}</p>
          <p className="mt-1.5 flex items-center gap-2 text-[13px] font-semibold text-ink-2">
            <span aria-hidden className={cx("h-2.5 w-2.5 shrink-0 rounded-full", STATUS_DOT[status])} />
            {t(`status.${status}`)}
            <span className="font-normal text-ink-3">· {fmt.ago(bot.lastStatusChange)}</span>
          </p>
        </div>
        <dl className="flex gap-6">
          <div>
            <dt className="text-[12px] text-ink-3">{t("row.servers")}</dt>
            <dd className="clock text-[24px] leading-none">{format.number(bot.totalGuilds)}</dd>
          </div>
          <div>
            <dt className="text-[12px] text-ink-3">{t("row.songsPlayed")}</dt>
            <dd className="clock text-[24px] leading-none">{format.number(bot.totalSongsPlayed)}</dd>
          </div>
        </dl>
        <div className="flex items-center gap-1.5">
          {bot.inviteUrl ? (
            <a
              href={bot.inviteUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-ink px-3 text-[13px] font-semibold transition-colors hover:bg-ink hover:text-stock"
            >
              <Plus size={13} aria-hidden /> {t("row.addToServer")}
            </a>
          ) : null}
          {running ? (
            <Button size="sm" variant="outline" busy={pending === `${bot.botId}-stop`} disabled={busy} onClick={() => onAction("stop")}>
              <Square size={13} /> {t("row.stop")}
            </Button>
          ) : (
            <Button size="sm" variant="ink" busy={pending === `${bot.botId}-start`} disabled={busy} onClick={() => onAction("start")}>
              <Play size={13} /> {t("row.start")}
            </Button>
          )}
          <IconButton
            label={t("row.restart")}
            size={32}
            className="hover:bg-ink/[0.07]"
            disabled={busy || bot.status === "offline"}
            onClick={() => onAction("restart")}
          >
            <RotateCw size={16} className={cx(pending === `${bot.botId}-restart` && "animate-spin")} />
          </IconButton>
          <IconButton label={t("row.unlinkLabel", { name: bot.botUsername })} size={32} className="hover:bg-now hover:text-white" disabled={busy} onClick={onAskUnlink}>
            <Unlink size={16} />
          </IconButton>
        </div>
      </div>

      {bot.lastError ? (
        <p className="mt-3 text-[13px] leading-snug text-now">
          {t.rich("row.lastError", {
            error: bot.lastError,
            label: (chunks) => <span className="font-semibold">{chunks}</span>,
          })}
        </p>
      ) : null}

      {confirming ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[4px] border border-now bg-paper px-3.5 py-2.5">
          <p className="min-w-0 flex-1 text-[14px]">
            {t.rich("row.confirmUnlink", { name: bot.botUsername, b: (chunks) => <strong>{chunks}</strong> })}
          </p>
          <div className="flex gap-2">
            <Button variant="danger" size="sm" busy={pending === `${bot.botId}-delete`} onClick={onUnlink}>
              {t("row.unlink")}
            </Button>
            <Button variant="ghost" size="sm" autoFocus onClick={onCancelUnlink}>
              {t("row.keep")}
            </Button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

function LinkForm({ onCancel, onLinked }: { onCancel: () => void; onLinked: (name: string, isPublic: boolean) => void }) {
  const t = useTranslations("account.myBots");
  const id = useId();
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cancel = () => {
    setToken("");
    onCancel();
  };

  return (
    <form
      autoComplete="off"
      onSubmit={async (e) => {
        e.preventDefault();
        const value = token.trim();
        if (!value || busy) return;
        setBusy(true);
        setError(null);
        // The token leaves the field as soon as it's sent; it is never kept or shown again.
        setToken("");
        try {
          const res = await fetch("/api/user/bots", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token: value }),
          });
          const body = await readJson(res);
          if (!res.ok) throw new Error(body.error || t("errors.link"));
          const linked = body as { bot?: { botUsername?: string }; isPublic?: boolean };
          onLinked(linked.bot?.botUsername ?? t("link.fallbackName"), Boolean(linked.isPublic));
        } catch (err) {
          setError(t("link.retry", { error: err instanceof Error ? err.message : t("errors.link") }));
        } finally {
          setBusy(false);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") cancel();
      }}
      aria-label={t("link.title")}
      className="mb-6 grid gap-4 rounded-[4px] border-2 border-ink bg-paper p-4 sm:p-5"
    >
      <div>
        <h2 className="bill text-[30px]">{t("link.title")}</h2>
        <p className="mt-1 text-[14px] leading-relaxed text-ink-2">{t("link.body")}</p>
      </div>
      <div>
        <label htmlFor={`${id}-token`} className="mb-1.5 flex items-center gap-1.5 text-[14px] font-semibold">
          <KeyRound size={15} aria-hidden /> {t("link.tokenLabel")}
        </label>
        <TextInput
          id={`${id}-token`}
          type="password"
          autoFocus
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          data-1p-ignore
          data-lpignore="true"
          data-bwignore
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-err` : undefined}
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder={t("link.placeholder")}
        />
        {error ? (
          <p id={`${id}-err`} role="alert" className="mt-2 text-[13px] text-now">
            {error}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="ink" busy={busy} disabled={!token.trim()}>
          {busy ? t("link.checking") : t("link.submit")}
        </Button>
        <Button type="button" variant="ghost" onClick={cancel}>
          {t("link.cancel")}
        </Button>
      </div>
    </form>
  );
}
