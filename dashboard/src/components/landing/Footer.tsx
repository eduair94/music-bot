import CookieSettingsButton from "@/components/analytics/CookieSettingsButton";
import BrandMark from "@/components/common/BrandMark";
import LocaleSwitcher from "@/components/common/LocaleSwitcher";
import FeedbackTrigger from "@/components/feedback/FeedbackTrigger";
import { Link } from "@/i18n/navigation";
import { ANALYTICS_ENABLED } from "@/lib/analytics/config";
import { GITHUB_ISSUES_URL, GITHUB_URL, PATREON_URL, SPOTIFY_PROVIDER_HOST, SPOTIFY_PROVIDER_URL } from "@/lib/site";
import { Github } from "lucide-react";
import { useTranslations } from "next-intl";
import { FaDiscord, FaPatreon } from "react-icons/fa";

const linkClass = "inline-block py-2 text-dune hover:text-cream transition-colors rounded-sm";
const iconLinkClass =
  "w-11 h-11 bg-panel-raised border border-line-strong hover:border-amber/60 hover:text-amber rounded-lg flex items-center justify-center text-dune transition-colors";

export default function Footer() {
  const t = useTranslations("landing.footer");
  const tl = useTranslations("landing");
  const currentYear = new Date().getFullYear();

  return (
    <footer className="bg-panel border-t border-line">
      {/* Tick ruler crown */}
      <div className="ruler-x" aria-hidden="true" />

      <div className="shell py-16">
        {/* Link columns start on column 9, the line every section lede starts on. */}
        <div className="grid gap-12 md:grid-cols-12 md:gap-x-8">
          <div className="md:col-span-6 lg:col-span-5">
            <div className="flex items-center gap-3 mb-5">
              <BrandMark size={38} />
              <span className="font-display text-xl font-bold tracking-tight">Bypass</span>
            </div>
            <p className="text-dune mb-6 max-w-md leading-relaxed">{t("blurb")}</p>
            <p className="text-sm text-dust mb-6">
              {t.rich("poweredBy", {
                provider: SPOTIFY_PROVIDER_HOST,
                link: (chunks) => (
                  <a
                    href={SPOTIFY_PROVIDER_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-amber hover:text-amber-hot underline underline-offset-2 transition-colors"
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
            <h2 id="footer-product" className="console-label mb-4">{t("product")}</h2>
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
            <h2 id="footer-support" className="console-label mb-4">{t("support")}</h2>
            <ul className="space-y-1.5 text-sm">
              <li><Link href="/support" prefetch={false} className={linkClass}>{t("discordServer")}</Link></li>
              <li><Link href="/status" prefetch={false} className={linkClass}>{t("status")}</Link></li>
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

        <div className="mt-12 pt-8 border-t border-line flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <p className="text-sm text-dust">{t("copyright", { year: String(currentYear) })}</p>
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
              tone="dark"
              className="text-dune hover:text-cream transition-colors"
              selectClassName="h-11 rounded-lg border border-line-strong hover:border-amber/60 text-sm transition-colors"
            />
          </div>
        </div>
      </div>
    </footer>
  );
}
