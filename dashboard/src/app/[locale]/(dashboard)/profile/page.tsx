import { auth } from "@/auth";
import { Connections, type ConnectNotice } from "@/components/fest/account/Connections";
import { PageHead } from "@/components/fest/account/PageHead";
import { getPlanStatus, hoursLeft, planName, type PlanStatus } from "@/components/fest/account/plan";
import { SignOutButton } from "@/components/fest/account/SignOutButton";
import { btn } from "@/components/fest/account/styles";
import { Link, redirect } from "@/i18n/navigation";
import { emptyConnections, isConnectErrorCode, isConnectionProvider, listConnections, type ConnectionView } from "@/lib/connections";
import { ArrowRight, Bot, LayoutGrid, LifeBuoy, ListMusic, Ticket } from "lucide-react";
import type { Locale } from "@/i18n/locales";
import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "account.profile" });
  return { title: t("title") };
}

const DEMO = process.env.NEXT_PUBLIC_DASH_DEMO === "1";

/** Copy: account.profile.shortcuts.<key>.title / .body. */
const LINKS = [
  { href: "/servers", icon: LayoutGrid, key: "servers" },
  { href: "/pass", icon: Ticket, key: "pass" },
  { href: "/collections", icon: ListMusic, key: "collections" },
  { href: "/my-bots", icon: Bot, key: "myBots" },
  { href: "/help", icon: LifeBuoy, key: "help" },
] as const;

async function PlanBlock({ plan, signedIn }: { plan: PlanStatus | null; signedIn: boolean }) {
  const t = await getTranslations("account");
  if (signedIn && !plan) {
    return (
      <>
        <p className="bill text-[44px] leading-none text-ink-3">{t("profile.plan.unknown")}</p>
        <p className="mt-2 text-[15px] text-ink-2">{t("profile.plan.unreadable")}</p>
      </>
    );
  }
  const name = plan ? planName(plan, { patron: t("plans.patron"), free: t("plans.free") }) : t("plans.free");
  const extras: string[] = [];
  if (plan?.booster) extras.push(t("profile.plan.booster"));
  if (plan?.voteUntil) extras.push(t("profile.plan.vote", { hours: hoursLeft(plan.voteUntil) }));
  return (
    <>
      <p className="bill text-[44px] leading-none">{name}</p>
      <p className="mt-2 text-[15px] text-ink-2">
        {plan?.patreon?.founder
          ? t("profile.plan.founder")
          : plan?.patreon
            ? t("profile.plan.patron")
            : t("profile.plan.free")}
      </p>
      {extras.map((x) => (
        <p key={x} className="mt-1.5 text-[15px] text-ink-2">
          {x}
        </p>
      ))}
    </>
  );
}

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** The outcome /api/connect/<p>/callback or /api/lastfm/callback sent back, if any. */
function connectNotice(params: Awaited<SearchParams>): ConnectNotice | null {
  const connected = first(params.connected);
  if (isConnectionProvider(connected)) return { kind: "connected", provider: connected };
  const error = first(params.connectError);
  if (!error) return null;
  const provider = first(params.provider);
  return { kind: "error", code: isConnectErrorCode(error) ? error : "failed", provider: isConnectionProvider(provider) ? provider : null };
}

async function readConnections(discordId: string | null): Promise<ConnectionView[] | null> {
  if (!discordId) return emptyConnections();
  try {
    return await listConnections(discordId);
  } catch (error) {
    console.error("[profile] connections:", error instanceof Error ? error.message : error);
    return null;
  }
}

export default async function ProfilePage({ searchParams }: { searchParams: SearchParams }) {
  const session = await auth();
  if (!session && !DEMO) redirect({ href: "/login", locale: await getLocale() });
  const t = await getTranslations("account.profile");

  const user = {
    name: session?.user?.name ?? "rook",
    image: session?.user?.image ?? null,
    email: session?.user?.email ?? null,
    discordId: session?.user?.discordId ?? null,
  };
  const [plan, connections] = await Promise.all([
    user.discordId ? getPlanStatus(user.discordId) : null,
    readConnections(user.discordId),
  ]);
  const notice = connectNotice(await searchParams);

  return (
    <>
      <PageHead title={t("title")} status={session ? t("status.signedIn") : t("status.demo")} />

      <div data-clarity-mask="True" className="grid gap-x-10 gap-y-12 px-4 pb-24 pt-8 sm:px-6 lg:grid-cols-12">
        {/* Who you are */}
        <section aria-label={t("accountLabel")} className="lg:col-span-4 xl:col-span-3">
          {user.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={user.image} alt="" width={112} height={112} className="h-28 w-28 rounded-[4px] border-2 border-ink object-cover" />
          ) : (
            <span aria-hidden className="bill flex h-28 w-28 items-center justify-center rounded-[4px] border-2 border-ink bg-ink text-[64px] text-stock">
              {user.name.slice(0, 1)}
            </span>
          )}
          <h2 className="bill mt-5 break-words text-[44px]">{user.name}</h2>
          <dl className="mt-4 space-y-3 border-t border-rule pt-4 text-[14px]">
            <div>
              <dt className="text-ink-3">{t("discordId")}</dt>
              <dd className="clock mt-0.5 text-[17px] text-ink">{user.discordId ?? t("notAvailable")}</dd>
            </div>
            {user.email ? (
              <div>
                <dt className="text-ink-3">{t("email")}</dt>
                <dd className="mt-0.5 break-all text-ink">{user.email}</dd>
              </div>
            ) : null}
          </dl>
          {session ? <SignOutButton className="mt-6" /> : null}
        </section>

        <div className="min-w-0 lg:col-span-8 xl:col-span-7">
          {/* Plan */}
          <section aria-labelledby="plan">
            <h2 id="plan" className="bill text-[32px]">
              {t("plan.title")}
            </h2>
            <div className="mt-3 flex flex-wrap items-end justify-between gap-x-8 gap-y-4 border-t-2 border-ink pt-4">
              <div className="min-w-0 max-w-[52ch]">
                <PlanBlock plan={plan} signedIn={Boolean(user.discordId)} />
              </div>
              <Link href="/premium" className={btn(plan?.patreon ? "outline" : "ink")}>
                {plan?.patreon ? t("plan.about") : t("plan.see")} <ArrowRight size={16} aria-hidden />
              </Link>
            </div>
          </section>

          {/* Spotify / YouTube accounts the bot can read for /library */}
          <Connections connections={connections} notice={notice} demo={!session} />

          {/* Elsewhere in your account */}
          <section aria-labelledby="shortcuts" className="mt-16">
            <h2 id="shortcuts" className="bill text-[32px]">
              {t("shortcuts.title")}
            </h2>
            <ul className="mt-3 border-b border-rule">
              {LINKS.map(({ href, icon: Icon, key }) => (
                <li key={href} className="border-t border-rule first:border-t-2 first:border-ink">
                  <Link
                    href={href}
                    className="group flex items-center gap-4 px-2 py-3.5 transition-colors duration-150 hover:bg-ink hover:text-stock focus-visible:bg-ink focus-visible:text-stock"
                  >
                    <Icon size={20} aria-hidden className="shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[16px] font-semibold">{t(`shortcuts.${key}.title`)}</span>
                      <span className="block text-[14px] text-ink-2 transition-colors group-hover:text-stock/75 group-focus-visible:text-stock/75">
                        {t(`shortcuts.${key}.body`)}
                      </span>
                    </span>
                    <ArrowRight size={18} aria-hidden className="shrink-0 transition-transform duration-150 group-hover:translate-x-1" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </>
  );
}
