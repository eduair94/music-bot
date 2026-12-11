import SectionHeader from "@/components/landing/SectionHeader";
import Testimonials from "@/components/landing/Testimonials";
import type { PublicStats } from "@/lib/public-stats-shape";
import type { Testimonial } from "@/lib/testimonials-shape";
import { Link } from "@/i18n/navigation";
import { GITHUB_URL } from "@/lib/site";
import { useFormatter, useTranslations } from "next-intl";
import { INVITE_PERMISSION_LIST } from "../../../../shared/invitePermissions";

/** Spelled out up to twelve by the message itself ("Ten permissions, no admin"). */
const permissionCount = INVITE_PERMISSION_LIST.length;

const linkClass =
  "text-sm font-medium text-cream underline decoration-line-strong underline-offset-4 transition-colors hover:decoration-amber";

interface TrustItem {
  title: string;
  body: string;
  meta: React.ReactNode;
  link: React.ReactNode;
}

/**
 * Things a server admin can verify before inviting Bypass: the source, the
 * live status, the permission list. Live values come from the page (they may
 * be null, in which case the line is left out rather than faked). Quotes the
 * owner featured follow the three checks; with none, that block is absent.
 */
export default function Trust({
  stats,
  pushedAt,
  testimonials = [],
}: {
  stats: PublicStats | null;
  pushedAt: string | null;
  testimonials?: Testimonial[];
}) {
  const t = useTranslations("landing.trust");
  const format = useFormatter();
  const num = (chunks: React.ReactNode) => <span className="font-mono tabular-nums text-cream">{chunks}</span>;
  const items: TrustItem[] = [
    {
      title: t("openSource.title"),
      body: t("openSource.body"),
      meta: pushedAt
        ? t("openSource.lastPush", {
            date: format.dateTime(new Date(pushedAt), { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }),
          })
        : null,
      link: (
        <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" className={linkClass}>
          {t("openSource.link")}
          <span className="sr-only"> {t("openSource.linkSr")}</span>
        </a>
      ),
    },
    {
      title: t("liveStatus.title"),
      body: t("liveStatus.body"),
      meta: stats ? (
        <span className="inline-flex items-center gap-2.5">
          <span className={stats.online === 0 ? "led led--off" : "led"} aria-hidden="true" />
          <span>{t.rich("liveStatus.online", { online: stats.online, total: stats.players.length, num })}</span>
        </span>
      ) : null,
      link: (
        <Link href="/status" prefetch={false} className={linkClass}>
          {t("liveStatus.link")}
        </Link>
      ),
    },
    {
      title: t("permissions.title", { count: permissionCount }),
      body: t("permissions.body"),
      meta: null,
      link: (
        <Link prefetch={false} href="/install#permissions" className={linkClass}>
          {t("permissions.link")}
        </Link>
      ),
    },
  ];

  return (
    <section id="trust" className="section-y border-b border-line" aria-labelledby="trust-title">
      <div className="shell-wide">
        <SectionHeader
          id="trust-title"
          title={t("title")}
          lede={t("lede")}
        />

        {/* Four-row subgrid (title, body, live line, link) so the rows line up across columns. */}
        <ul className="grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-3" role="list">
          {items.map((item) => (
            <li key={item.title} className="row-span-4 grid grid-rows-subgrid gap-y-0 border-t border-line pt-5 sm:pt-6">
              <h3 className="font-display text-xl font-semibold text-cream">{item.title}</h3>
              <p className="mt-2 max-w-[40ch] text-[0.9375rem] text-dune leading-relaxed text-pretty">{item.body}</p>
              <p className="mt-4 text-sm text-dune empty:mt-0">{item.meta}</p>
              <p className="mt-4">{item.link}</p>
            </li>
          ))}
        </ul>

        <Testimonials items={testimonials} />
      </div>
    </section>
  );
}
