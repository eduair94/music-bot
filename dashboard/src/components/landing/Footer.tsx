import CookieSettingsButton from "@/components/analytics/CookieSettingsButton";
import LocaleSwitcher from "@/components/common/LocaleSwitcher";
import FeedbackTrigger from "@/components/feedback/FeedbackTrigger";
import { FestMark } from "@/components/fest/FestMark";
import { Link } from "@/i18n/navigation";
import { ANALYTICS_ENABLED } from "@/lib/analytics/config";
import { CONTACT_EMAIL, GITHUB_ISSUES_URL, GITHUB_URL, PATREON_URL, SPOTIFY_PROVIDER_HOST, SPOTIFY_PROVIDER_URL } from "@/lib/site";
import { Github } from "lucide-react";
import { useTranslations } from "next-intl";
import { FaDiscord, FaPatreon } from "react-icons/fa";

const linkClass = "inline-block py-2 text-ink-2 underline-offset-4 decoration-1 hover:text-ink hover:underline transition-colors rounded-sm";
const iconLinkClass =
  "w-11 h-11 border border-ink rounded-[4px] flex items-center justify-center text-ink hover:bg-ink hover:text-stock transition-colors";

export default function Footer() {
  const t = useTranslations("landing.footer");
  const tl = useTranslations("landing");
  const currentYear = new Date().getFullYear();

  return (
    <footer className="border-t-2 border-ink">

      <div className="shell-wide py-16">
        {/* Link columns start on column 9, the line every section lede starts on. */}
        <div className="grid gap-12 md:grid-cols-12 md:gap-x-8">
          <div className="md:col-span-6 lg:col-span-5">
            <div className="flex items-center gap-3 mb-5">
              <FestMark size={32} />
              <span className="bill text-[34px]">Bypass</span>
            </div>
            <p className="text-dune mb-6 max-w-md leading-relaxed">{t("blurb")}</p>
            <p className="text-sm text-ink-3 mb-6">
              {t.rich("poweredBy", {
                provider: SPOTIFY_PROVIDER_HOST,
                link: (chunks) => (
                  <a
                    href={SPOTIFY_PROVIDER_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold text-ink underline underline-offset-2"
                  >
                    {chunks}
                    <span className="sr-only"> {tl("newTab")}</span>
                  </a>
                ),
              })}
            </p>
            <ul className="flex gap-3" role="list" aria-label={t("communityLinks")}>
              <li>
                <Link href="/support" prefetch={false} className={iconLinkClass} aria-label={t("discordSupport")}>
                  <FaDiscord className="w-4 h-4" aria-hidden="true" />
                </Link>
              </li>
              <li>
                <a
                  href={GITHUB_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={iconLinkClass}
                  aria-label={t("githubRepo")}
                >
                  <Github className="w-4 h-4" aria-hidden="true" />
                </a>
              </li>
              <li>
                <a
                  href={PATREON_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={iconLinkClass}
                  aria-label={t("patreon")}
                >
                  <FaPatreon className="w-4 h-4" aria-hidden="true" />
                </a>
              </li>
            </ul>
          </div>

          <nav aria-labelledby="footer-product" className="md:col-span-3 lg:col-span-2 lg:col-start-9">
            <h2 id="footer-product" className="bill mb-3 text-[22px]">{t("product")}</h2>
            <ul className="space-y-1.5 text-sm">
              <li><Link prefetch={false} href="/#features" className={linkClass}>{t("features")}</Link></li>
              <li><Link prefetch={false} href="/commands" className={linkClass}>{t("commands")}</Link></li>
              <li><Link prefetch={false} href="/install" className={linkClass}>{t("installGuide")}</Link></li>
              <li><Link prefetch={false} href="/#pricing" className={linkClass}>{t("premium")}</Link></li>
              <li><Link prefetch={false} href="/compare" className={linkClass}>{t("compare")}</Link></li>
              <li><Link prefetch={false} href="/alternatives" className={linkClass}>{t("alternatives")}</Link></li>
              <li><Link href="/invite?ref=site-footer" prefetch={false} data-track-location="footer" className={linkClass}>{tl("addToDiscord")}</Link></li>
            </ul>
          </nav>

          <nav aria-labelledby="footer-support" className="md:col-span-3 lg:col-span-2 lg:col-start-11">
            <h2 id="footer-support" className="bill mb-3 text-[22px]">{t("support")}</h2>
            <ul className="space-y-1.5 text-sm">
              <li><Link href="/support" prefetch={false} className={linkClass}>{t("discordServer")}</Link></li>
              <li>
                <a href={`mailto:${CONTACT_EMAIL}`} className={`${linkClass} wrap-anywhere`}>
                  <span className="sr-only">{t("email")} </span>
                  {CONTACT_EMAIL}
                </a>
              </li>
              <li><Link href="/status" prefetch={false} className={linkClass}>{t("status")}</Link></li>
              <li><Link href="/changelog" prefetch={false} className={linkClass}>{t("changelog")}</Link></li>
              <li><FeedbackTrigger skin="studio" className={linkClass}>{t("sendFeedback")}</FeedbackTrigger></li>
              <li>
                <a href={GITHUB_ISSUES_URL} target="_blank" rel="noopener noreferrer" className={linkClass}>
                  {t("reportBug")}<span className="sr-only"> {tl("newTab")}</span>
                </a>
              </li>
              <li>
                <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" className={linkClass}>
                  {t("sourceCode")}<span className="sr-only"> {tl("newTab")}</span>
                </a>
              </li>
              <li>
                <a href={PATREON_URL} target="_blank" rel="noopener noreferrer" className={linkClass}>
                  Patreon<span className="sr-only"> {tl("newTab")}</span>
                </a>
              </li>
            </ul>
          </nav>
        </div>

        <div className="mt-12 pt-8 border-t border-rule flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <p className="text-sm text-ink-3">{t("copyright", { year: String(currentYear) })}</p>
          {/* Wraps under itself on phones: the legal links, then the language picker. */}
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <nav aria-label={t("legal")}>
              <ul className="flex flex-wrap gap-x-6 text-sm">
                <li><Link prefetch={false} href="/privacy" className={linkClass}>{t("privacy")}</Link></li>
                <li><Link prefetch={false} href="/terms" className={linkClass}>{t("terms")}</Link></li>
                {ANALYTICS_ENABLED ? <li><CookieSettingsButton className={linkClass} /></li> : null}
              </ul>
            </nav>
            <LocaleSwitcher
              tone="light"
              className="text-ink"
              selectClassName="h-11 rounded-[4px] border border-ink hover:bg-ink/[0.06] text-sm font-semibold transition-colors"
            />
          </div>
        </div>
      </div>
    </footer>
  );
}
