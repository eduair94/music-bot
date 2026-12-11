import { auth } from "@/auth";
import { LoginButton } from "@/components/auth/LoginButton";
import { textLink } from "@/components/fest/account/styles";
import { FestMark } from "@/components/fest/TopBar";
import { DEFAULT_LOCALE, isLocale, type Locale } from "@/i18n/locales";
import { Link, redirect } from "@/i18n/navigation";
import { localizedPath } from "@/i18n/seo";
import { AlertTriangle } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { SUPPORT_INVITE_URL } from "../../../../../../shared/links";

/** Auth.js sends failed sign-ins here with ?error=<type>. */
function errorKey(error: string) {
  if (error === "OAuthCallbackError" || error === "AccessDenied") return "errorDenied" as const;
  return "errorServer" as const;
}

/** Only same-site paths are allowed as the post-login destination. */
function safeCallback(raw: string | undefined): string {
  if (!raw) return "/servers";
  try {
    const url = new URL(raw, "http://local");
    if (url.origin !== "http://local") {
      // Absolute URL: keep only the path if it points back at this site.
      const site = process.env.NEXTAUTH_URL || process.env.AUTH_URL;
      if (!site || new URL(site).origin !== new URL(raw).origin) return "/servers";
    }
    const path = url.pathname + url.search;
    return path.startsWith("/") && !path.startsWith("//") && !unprefixed(path).path.startsWith("/login") ? path : "/servers";
  } catch {
    return "/servers";
  }
}

/** "/es/servers" → { locale: "es", path: "/servers" }; a path without a language prefix keeps `locale` undefined. */
function unprefixed(path: string): { locale?: Locale; path: string } {
  const first = path.split(/[/?#]/)[1];
  if (!isLocale(first)) return { path };
  const rest = path.slice(first.length + 1);
  return { locale: first, path: rest.startsWith("/") ? rest : `/${rest}` };
}

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const locale = (await params).locale as Locale;
  const t = await getTranslations({ locale, namespace: "auth.login" });
  return { title: t("metaTitle") };
}

export default async function LoginPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ error?: string | string[]; callbackUrl?: string | string[] }>;
}) {
  const session = await auth();
  const { locale: rawLocale } = await params;
  const pageLocale: Locale = isLocale(rawLocale) ? rawLocale : DEFAULT_LOCALE;
  const t = await getTranslations("auth.login");
  const { error, callbackUrl } = await searchParams;
  // The destination keeps the language it was asked in ("/es/servers"); a bare path gets this page's language.
  const target = unprefixed(safeCallback(Array.isArray(callbackUrl) ? callbackUrl[0] : callbackUrl));
  const nextLocale = target.locale ?? pageLocale;
  const next = localizedPath(nextLocale, target.path);

  if (session) redirect({ href: target.path, locale: nextLocale });

  const errorType = Array.isArray(error) ? error[0] : error;

  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      {/* The poster: four stages, one night. A short band on phones (low enough to keep the sign-in button on the first screen), the full column from lg. */}
      <div className="relative h-[15dvh] min-h-24 overflow-hidden sm:h-[26dvh] sm:min-h-40 border-b-2 border-ink lg:sticky lg:top-0 lg:h-dvh lg:border-b-0 lg:border-r-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/dash/login-bill.webp"
          alt=""
          width={1024}
          height={1536}
          fetchPriority="high"
          className="absolute inset-0 h-full w-full object-cover object-[50%_58%] lg:object-center"
        />
      </div>

      <main className="flex min-w-0 flex-col px-4 pb-8 pt-6 sm:px-10 lg:px-16 lg:pt-10">
        <Link href="/" className="flex items-center gap-2 self-start" aria-label={t("homeLabel")}>
          <FestMark />
          <span className="bill text-[30px]">Bypass</span>
        </Link>

        {/* On phones the extra-stages note follows the consent line, so the button is on the first screen. */}
        <div className="my-auto flex max-w-[31rem] flex-col py-6 sm:py-10 lg:py-16">
          <h1 className="bill text-balance text-[42px] sm:text-[68px] xl:text-[76px]">{t("headline")}</h1>
          <p className="mt-4 text-[16px] leading-relaxed text-ink-2 sm:mt-6 sm:text-[17px]">
            {t("intro")}
          </p>
          <p className="order-last mt-6 text-[16px] leading-relaxed text-ink-2 sm:order-none sm:mt-3 sm:text-[17px]">
            {t("extraStages")}
          </p>

          {errorType ? (
            <div role="alert" className="mt-7 flex gap-3 rounded-[4px] border border-now bg-paper px-3.5 py-3 text-[14px] leading-snug text-ink">
              <AlertTriangle size={18} className="mt-px shrink-0 text-now" aria-hidden />
              <p>
                {t.rich("errorHelp", {
                  message: t(errorKey(errorType)),
                  link: (chunks) => (
                    <a href={SUPPORT_INVITE_URL} target="_blank" rel="noreferrer" className={textLink}>
                      {chunks}
                    </a>
                  ),
                })}
              </p>
            </div>
          ) : null}

          <div className="mt-6 sm:mt-8">
            <LoginButton callbackUrl={next} />
          </div>
          <p className="mt-4 text-[13px] leading-relaxed text-ink-3">
            {t.rich("consent", {
              terms: (chunks) => (
                <Link href="/terms" className={textLink}>
                  {chunks}
                </Link>
              ),
              privacy: (chunks) => (
                <Link href="/privacy" className={textLink}>
                  {chunks}
                </Link>
              ),
            })}
          </p>
        </div>

        <footer className="flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-ink-3">
          <Link href="/" className="hover:text-ink">
            {t("home")}
          </Link>
          <Link href="/commands" className="hover:text-ink">
            {t("commands")}
          </Link>
          <a href={SUPPORT_INVITE_URL} target="_blank" rel="noreferrer" className="hover:text-ink">
            {t("support")}
          </a>
        </footer>
      </main>
    </div>
  );
}
