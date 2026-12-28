import { auth } from "@/auth";
import { PageHead } from "@/components/fest/account/PageHead";
import { btn, cx } from "@/components/fest/account/styles";
import { FeedbackButtons, InviteLink } from "@/components/pass/PassActions";
import { SkinRack } from "@/components/pass/SkinRack";
import { Link, redirect } from "@/i18n/navigation";
import type { Locale } from "@/i18n/locales";
import { demoPass, getPass } from "@/lib/pass";
import { SITE_URL } from "@/lib/site";
import { referralRef, trackedInviteUrl } from "../../../../../../shared/growth";
import { type BadgeState, shownProgress, skinOfBadge, type TaskState } from "../../../../../../shared/rewards";
import type { Pass } from "../../../../../../shared/rewardsRead";
import { Check } from "lucide-react";
import type { Metadata } from "next";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import Image from "next/image";
import type { ReactNode } from "react";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "pass" });
  return { title: t("title") };
}

const DEMO = process.env.NEXT_PUBLIC_DASH_DEMO === "1";

function Bar({ value, target, label }: { value: number; target: number; label: string }) {
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={target} aria-valuenow={value} className="h-2.5 border border-ink bg-stock-deep">
      <div className="h-full bg-ink" style={{ width: `${Math.min(100, (value / target) * 100)}%` }} />
    </div>
  );
}

function Section({ id, title, note, children, className }: { id: string; title: string; note?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section aria-labelledby={id} className={className}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b-2 border-ink pb-2">
        <h2 id={id} className="bill text-[32px]">
          {title}
        </h2>
        {note ? <p className="text-[14px] text-ink-2">{note}</p> : null}
      </div>
      {children}
    </section>
  );
}

/** One task: what to do, how far along, what it pays. */
async function TaskRow({ task }: { task: TaskState }) {
  const [t, format] = await Promise.all([getTranslations("pass.tasks"), getFormatter()]);
  const text = t(task.metric, { n: task.target });
  return (
    <li className="border-b border-rule py-3.5">
      <div className="flex items-start justify-between gap-4">
        <p className={cx("min-w-0 text-[16px] font-semibold", task.done && "text-ink-3 line-through")}>{text}</p>
        <p className="shrink-0 text-[14px] text-ink-2">
          {task.done ? (
            <span className="inline-flex items-center gap-1 font-semibold text-ink">
              <Check size={15} aria-hidden /> {t("done")}
            </span>
          ) : (
            t("xp", { xp: task.xp })
          )}
        </p>
      </div>
      {task.done ? null : (
        <div className="mt-2.5 grid grid-cols-[1fr_auto] items-center gap-3">
          <Bar value={task.value} target={task.target} label={text} />
          <span className="clock text-[14px] text-ink-2">
            {format.number(task.value)} / {format.number(task.target)}
          </span>
        </div>
      )}
    </li>
  );
}

async function EventBlock({ pass, now }: { pass: Pass; now: number }) {
  const [t, format] = await Promise.all([getTranslations("pass"), getFormatter()]);
  const { event, next } = pass;
  if (!event) {
    return (
      <p className="text-[15px] text-ink-2">
        {t("event.next", { name: t(`event.${next.kind}.name`), when: format.relativeTime(next.startsAt, now) })}
      </p>
    );
  }
  const skin = skinOfBadge(event.badge);
  return (
    <section aria-labelledby="event" className="grid gap-5 border-2 border-ink bg-paper p-4 sm:grid-cols-[auto_1fr] sm:items-center sm:p-5">
      <Image src={`/pass/badges/${event.badge}.webp`} alt="" width={128} height={128} unoptimized className="h-28 w-28 sm:h-32 sm:w-32" />
      <div className="min-w-0">
        <h2 id="event" className="bill break-words text-[36px] leading-[0.95]">
          {t(`event.${event.kind}.name`)}
        </h2>
        <p className="mt-1.5 text-[14px] text-ink-2">{t("event.ends", { when: format.relativeTime(event.endsAt, now) })}</p>
        <ul className="mt-1">
          <TaskRow task={event.task} />
        </ul>
        {skin ? <p className="mt-3 text-[14px] text-ink-2">{t("event.prize", { badge: t(`badge.${event.badge}.name`), skin: t(`skin.${skin}`) })}</p> : null}
      </div>
    </section>
  );
}

async function BadgeCell({ badge }: { badge: BadgeState }) {
  const [t, format] = await Promise.all([getTranslations("pass"), getFormatter()]);
  const name = t(`badge.${badge.id}.name`);
  const reached = badge.value >= badge.target;
  const shown = shownProgress(badge);
  return (
    <li className="flex min-w-0 flex-col items-center text-center">
      <Image
        src={`/pass/badges/${badge.id}.webp`}
        alt=""
        width={256}
        height={256}
        unoptimized
        className={cx("h-auto w-full max-w-[132px]", !badge.owned && "opacity-20 grayscale")}
      />
      <h3 className={cx("mt-2 text-[15px] font-semibold", !badge.owned && "text-ink-2")}>{name}</h3>
      <p className="mt-0.5 text-[13px] text-ink-2">{!badge.owned && reached ? t("badges.ready") : t(`badge.${badge.id}.how`)}</p>
      {badge.owned ? (
        <span className="sr-only">{t("badges.owned")}</span>
      ) : badge.value > 0 && !reached ? (
        <div className="mt-2 w-full max-w-[132px]">
          <Bar value={badge.value} target={badge.target} label={name} />
          <p className="clock mt-1 text-[13px] text-ink-2">
            {format.number(shown.value)} / {format.number(shown.target)}
          </p>
        </div>
      ) : null}
    </li>
  );
}

/** The Pass: music tasks, the event on, badges, card skins and the personal invite link (the bot's /pass, on the web). */
export default async function PassPage() {
  const session = await auth();
  if (!session && !DEMO) redirect({ href: "/login", locale: await getLocale() });
  const [t, format] = await Promise.all([getTranslations("pass"), getFormatter()]);
  const userId = session?.user?.discordId ?? null;
  const now = Date.now();
  const pass = userId ? await getPass(userId) : demoPass(now);

  if (!pass) {
    return (
      <>
        <PageHead title={t("title")} />
        <div className="px-4 pb-24 pt-10 sm:px-6">
          <h2 className="bill text-[36px]">{t("unavailable.title")}</h2>
          <p className="mt-2 max-w-[52ch] text-[16px] text-ink-2">{t("unavailable.body")}</p>
        </div>
      </>
    );
  }

  const owned = pass.badges.filter((b) => b.owned).map((b) => b.id);
  const status = !userId
    ? t("status.demo")
    : pass.week
      ? t("status.points", { points: pass.week.points, rank: format.number(pass.week.rank) })
      : t("status.none");
  const invite = trackedInviteUrl(SITE_URL, userId ? referralRef(userId) : "site");

  return (
    <>
      <PageHead title={t("title")} status={status} />
      <div className="mx-auto max-w-[1180px] space-y-14 px-4 pb-24 pt-8 sm:px-6">
        <div className="space-y-8">
          <EventBlock pass={pass} now={now} />
          <div className="grid gap-x-12 gap-y-10 md:grid-cols-2">
            {([["today", pass.daily, pass.dailyEndsAt], ["week", pass.weekly, pass.weeklyEndsAt]] as const).map(([key, tasks, endsAt]) => (
              <Section key={key} id={key} title={t(`tasks.${key}`)} note={t("tasks.changes", { when: format.relativeTime(endsAt, now) })}>
                <ul>
                  {tasks.map((task) => (
                    <TaskRow key={task.id} task={task} />
                  ))}
                </ul>
              </Section>
            ))}
          </div>
          <p className="max-w-[70ch] text-[14px] text-ink-2">{t("tasks.same")}</p>
        </div>

        <Section id="badges" title={t("badges.title")} note={t("badges.count", { have: owned.length, all: pass.badges.length })}>
          <ul className="mt-6 grid grid-cols-2 gap-x-4 gap-y-8 min-[380px]:grid-cols-3 sm:grid-cols-4 lg:grid-cols-5">
            {pass.badges.map((badge) => (
              <BadgeCell key={badge.id} badge={badge} />
            ))}
          </ul>
        </Section>

        <Section id="skins" title={t("skins.title")}>
          <p className="mb-6 mt-3 max-w-[60ch] text-[15px] text-ink-2">{t("skins.about")}</p>
          <SkinRack owned={owned} initial={pass.skin} demo={!userId} />
        </Section>

        <div className="grid gap-x-12 gap-y-12 md:grid-cols-2">
          <Section id="invite" title={t("invite.title")}>
            <p className="mb-4 mt-3 text-[15px] text-ink-2">{t("invite.about")}</p>
            {userId ? (
              <InviteLink url={invite} />
            ) : (
              <Link href="/login" className={btn("ink")}>
                {t("invite.copy")}
              </Link>
            )}
            <p className="mt-3 text-[13px] text-ink-3">{t("invite.rules")}</p>
          </Section>
          <Section id="feedback" title={t("feedback.title")}>
            <p className="mb-4 mt-3 text-[15px] text-ink-2">{t("feedback.about")}</p>
            <FeedbackButtons />
          </Section>
        </div>
      </div>
    </>
  );
}
