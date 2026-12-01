"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Link } from "@/i18n/navigation";
import { ArrowUpRight } from "lucide-react";
import { isDemo } from "@/lib/dash/demo";
import { useGuildLive, type AccessProblem } from "@/lib/dash/live";
import { openInviteWindow } from "./StageInvites";
import { Button } from "./ui";

/** Loading and access states for a server; renders the page once the fleet is known. */
export function GuildGate({ children }: { children: React.ReactNode }) {
  const { fleet, error, problem, refresh } = useGuildLive();
  const t = useTranslations("dash.gate");

  if (!fleet && problem?.code === "bot_missing") return <BotMissing problem={problem} />;

  if (error && !fleet) {
    return (
      <section className="mx-auto grid max-w-3xl items-center gap-8 px-4 py-16 sm:grid-cols-[1fr_16rem] sm:px-6">
        <div>
          <h1 className="bill text-[44px]">{t("error.title")}</h1>
          <p className="mt-3 max-w-prose text-[15px] text-ink-2">{t("error.body", { error })}</p>
          <div className="mt-6 flex flex-wrap gap-2">
            <Button variant="ink" onClick={() => void refresh()}>
              {t("error.retry")}
            </Button>
            <Link href="/servers" className="inline-flex h-10 items-center rounded-[4px] border border-ink px-4 text-sm font-semibold hover:bg-ink hover:text-stock">
              {t("back")}
            </Link>
          </div>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/dash/empty-stage.webp" alt="" width={480} height={320} className="w-full" />
      </section>
    );
  }

  if (!fleet) {
    return (
      <div aria-busy="true" aria-label={t("loading")} className="px-4 py-6 sm:px-6">
        <div className="mb-6 h-12 w-48 animate-pulse rounded-[4px] bg-ink/10" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-[60vh] animate-pulse rounded-[4px] bg-ink/[0.06]" style={{ animationDelay: `${i * 120}ms` }} />
          ))}
        </div>
      </div>
    );
  }

  return <>{children}</>;
}

const backLink =
  "inline-flex h-10 items-center rounded-[4px] border border-ink px-4 text-sm font-semibold transition-colors hover:bg-ink hover:text-stock";

/**
 * Bypass isn't in the server yet. A member who can add bots gets the invite
 * (or, coming from the server list with `?setup=1`, is told to finish in the
 * Discord tab that just opened); the page checks every few seconds and opens
 * the bill, with the extra stages on offer, as soon as Bypass arrives.
 */
function BotMissing({ problem }: { problem: AccessProblem }) {
  const { guildId, refresh } = useGuildLive();
  const t = useTranslations("dash.gate");
  const demo = isDemo(guildId);
  const [opened, setOpened] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const name = problem.guildName ?? t("missing.thisServer");
  const invite = problem.canManage ? problem.inviteUrl : null;

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("setup") === "1") setOpened(true);
  }, []);

  // Quicker than the page's own fallback polling while someone is adding Bypass.
  useEffect(() => {
    if (!opened || demo) return;
    const id = setInterval(() => void refresh(), 3000);
    const onBack = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onBack);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onBack);
    };
  }, [demo, opened, refresh]);

  const open = () => {
    if (!invite) return;
    const w = openInviteWindow(invite, 1, demo);
    setBlocked(!w);
    setOpened(true);
  };

  return (
    <section className="mx-auto grid max-w-4xl items-center gap-8 px-4 py-16 sm:grid-cols-[minmax(0,1fr)_16rem] sm:px-6">
      <div className="min-w-0">
        <h1 className="bill text-balance text-[44px] sm:text-[52px]">{t("missing.title", { name })}</h1>
        {invite ? (
          <>
            <p className="mt-3 max-w-[56ch] text-[15px] leading-relaxed text-ink-2">
              {blocked ? t("missing.blocked") : opened ? t("missing.opened") : t("missing.intro", { name })}
            </p>
            {opened && !blocked ? (
              <p aria-live="polite" className="mt-4 flex items-center gap-2 text-[13px] font-semibold text-ink-2">
                <span aria-hidden className="now-dot h-2 w-2 rounded-full bg-ink" />
                {t("missing.waiting")}
              </p>
            ) : null}
            <div className="mt-6 flex flex-wrap gap-2">
              {blocked ? (
                <a
                  href={invite}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => {
                    if (demo) e.preventDefault();
                    setBlocked(false);
                  }}
                  className="inline-flex h-10 items-center gap-2 rounded-[4px] bg-ink px-4 text-sm font-semibold text-stock transition-colors hover:bg-ink-2"
                >
                  {t("missing.openDiscord")} <ArrowUpRight size={15} aria-hidden />
                </a>
              ) : (
                <Button variant={opened ? "outline" : "ink"} onClick={open}>
                  {opened ? t("missing.openAgain") : t("missing.add", { name })} <ArrowUpRight size={15} aria-hidden />
                </Button>
              )}
              <Link href="/servers" className={backLink}>
                {t("back")}
              </Link>
            </div>
          </>
        ) : (
          <>
            <p className="mt-3 max-w-[56ch] text-[15px] leading-relaxed text-ink-2">{t("missing.noPermission", { name })}</p>
            <div className="mt-6 flex flex-wrap gap-2">
              <Button variant="ink" onClick={() => void refresh()}>
                {t("missing.checkAgain")}
              </Button>
              <Link href="/servers" className={backLink}>
                {t("back")}
              </Link>
            </div>
          </>
        )}
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/dash/empty-stage.webp" alt="" width={480} height={320} className="w-full" />
    </section>
  );
}
