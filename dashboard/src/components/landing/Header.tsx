"use client";

import BrandMark from "@/components/common/BrandMark";
import LocaleSwitcher from "@/components/common/LocaleSwitcher";
import { Link, usePathname } from "@/i18n/navigation";
import { settleHashScroll } from "@/lib/hashScroll";
import { PATREON_URL } from "@/lib/site";
import { Menu, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { FaDiscord, FaPatreon } from "react-icons/fa";

const NAV_LINKS = [
  { href: "/#features", id: "features" },
  { href: "/commands", id: "commands" },
  { href: "/install", id: "install" },
  { href: "/support", id: "support" },
  { href: "/dashboard", id: "dashboard" },
] as const;

export default function Header() {
  const t = useTranslations("landing.client.header");
  const [isScrolled, setIsScrolled] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const pathname = usePathname();
  const menuId = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  // Deep links like /#pricing: correct the jump once the lazily rendered sections have real heights.
  useEffect(() => settleHashScroll(), [pathname]);

  useEffect(() => {
    const handleScroll = () => setIsScrolled(window.scrollY > 50);
    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  // Lock body scroll, keep focus out of the page behind the drawer, and close
  // on Escape or once the desktop nav takes over at lg.
  useEffect(() => {
    if (!isMenuOpen) return;
    const toggle = toggleRef.current;
    const behind = [document.getElementById("main"), document.querySelector("footer")];
    document.body.style.overflow = "hidden";
    behind.forEach((el) => el?.setAttribute("inert", ""));
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsMenuOpen(false);
    };
    const desktop = window.matchMedia("(min-width: 64rem)");
    const onDesktop = (e: MediaQueryListEvent) => {
      if (e.matches) setIsMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    desktop.addEventListener("change", onDesktop);
    return () => {
      document.body.style.overflow = "";
      behind.forEach((el) => el?.removeAttribute("inert"));
      window.removeEventListener("keydown", onKey);
      desktop.removeEventListener("change", onDesktop);
      toggle?.focus();
    };
  }, [isMenuOpen]);

  const closeMenu = () => setIsMenuOpen(false);

  return (
    <>
      <header
        className={`fixed top-0 left-0 right-0 z-50 transition-[background-color,border-color] duration-300 border-b ${
          isScrolled
            ? "bg-coal border-line"
            : "bg-transparent border-transparent"
        }`}
      >
        <div className="shell">
          {/* Equal outer columns keep the link group on the page's true centre. */}
          <nav
            className="grid grid-cols-[1fr_auto] lg:grid-cols-[1fr_auto_1fr] items-center gap-6 h-18"
            aria-label={t("primaryNav")}
          >
            <Link prefetch={false} href="/" className="justify-self-start flex items-center gap-3 rounded-md" aria-label={t("home")}>
              <BrandMark size={36} />
              <span className="font-display text-xl font-bold tracking-tight">
                Bypass
              </span>
            </Link>

            <ul className="hidden lg:flex items-center gap-1">
              {NAV_LINKS.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    prefetch={false}
                    aria-current={pathname === link.href ? "page" : undefined}
                    className="inline-flex items-center px-3 py-2.5 text-sm text-dune hover:text-cream aria-[current=page]:text-cream transition-colors font-medium rounded-md"
                  >
                    {t(`nav.${link.id}`)}
                  </Link>
                </li>
              ))}
            </ul>

            <div className="justify-self-end flex items-center gap-3">
              {/* Icon-only at lg so the side columns stay narrow enough to keep the nav centred.
                  The language picker is icon-only too: the select is as wide as the box and its
                  text is transparent, while the open list keeps its own colours. */}
              <LocaleSwitcher
                tone="dark"
                className="hidden lg:inline-flex text-dune hover:text-cream transition-colors [&_svg]:start-3"
                selectClassName="h-10 w-10 rounded-lg border border-line-strong hover:border-amber/60 text-sm text-transparent transition-colors"
              />
              <a
                href={PATREON_URL}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t("patreonNewTab")}
                className="hidden lg:inline-flex h-10 w-10 xl:w-auto xl:px-4 items-center justify-center gap-2 text-sm text-dune hover:text-cream border border-line-strong hover:border-amber/60 rounded-lg transition-colors font-medium"
              >
                <FaPatreon className="w-4 h-4" aria-hidden="true" />
                <span className="hidden xl:inline">Patreon</span>
              </a>
              <Link
                href="/invite?ref=site-header"
                prefetch={false}
                data-track-location="header"
                className="hidden sm:inline-flex h-10 items-center gap-2 px-5 text-sm bg-amber hover:bg-amber-hot text-coal rounded-lg transition-colors font-semibold"
              >
                <FaDiscord className="w-4 h-4" aria-hidden="true" />
                {t("addToDiscord")}
              </Link>

              <button
                ref={toggleRef}
                type="button"
                onClick={() => setIsMenuOpen((open) => !open)}
                className="lg:hidden -mr-2.5 p-2.5 text-dune hover:text-cream z-50 rounded-md"
                aria-label={isMenuOpen ? t("closeMenu") : t("openMenu")}
                aria-expanded={isMenuOpen}
                aria-controls={menuId}
              >
                {isMenuOpen ? (
                  <X className="w-6 h-6" aria-hidden="true" />
                ) : (
                  <Menu className="w-6 h-6" aria-hidden="true" />
                )}
              </button>
            </div>
          </nav>
        </div>
      </header>

      {/* Mobile overlay */}
      <div
        className={`fixed inset-0 bg-black/70 backdrop-blur-sm z-40 lg:hidden transition-opacity duration-300 motion-reduce:transition-none ${
          isMenuOpen ? "opacity-100" : "opacity-0 pointer-events-none"
        }`}
        onClick={closeMenu}
        aria-hidden="true"
      />

      {/* Mobile drawer */}
      <aside
        id={menuId}
        role="dialog"
        aria-modal="true"
        aria-label={t("siteMenu")}
        inert={!isMenuOpen}
        className={`fixed top-0 left-0 h-full w-72 max-w-[85vw] bg-panel border-r border-line z-50 lg:hidden transform transition-transform duration-300 ease-out motion-reduce:transition-none ${
          isMenuOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex flex-col h-full">
          <div className="flex items-center justify-between p-5 border-b border-line">
            <Link prefetch={false}
              href="/"
              className="flex items-center gap-3 rounded-md"
              onClick={closeMenu}
              aria-label={t("home")}
            >
              <BrandMark size={34} />
              <span className="font-display text-lg font-bold">Bypass</span>
            </Link>
            <button
              ref={closeRef}
              type="button"
              onClick={closeMenu}
              className="-mr-2.5 p-2.5 text-dune hover:text-cream transition-colors rounded-md"
              aria-label={t("closeMenu")}
            >
              <X className="w-6 h-6" aria-hidden="true" />
            </button>
          </div>

          <nav className="flex-1 py-4" aria-label={t("mobileNav")}>
            <ul className="flex flex-col gap-1 px-3">
              {NAV_LINKS.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    prefetch={false}
                    onClick={closeMenu}
                    aria-current={pathname === link.href ? "page" : undefined}
                    className="flex items-center min-h-11 px-4 py-3 text-dune hover:text-cream aria-[current=page]:text-cream hover:bg-panel-raised rounded-lg transition-colors font-medium"
                  >
                    {t(`nav.${link.id}`)}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          <div className="p-5 border-t border-line space-y-3">
            <LocaleSwitcher
              tone="dark"
              className="flex w-full text-dune hover:text-cream transition-colors"
              selectClassName="w-full min-h-11 py-3 rounded-lg border border-line-strong hover:border-amber/60 font-medium transition-colors"
            />
            <a
              href={PATREON_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center gap-2 min-h-11 px-4 py-3 text-dune border border-line-strong hover:border-amber/60 hover:text-cream rounded-lg transition-colors font-medium"
            >
              <FaPatreon className="w-4 h-4" aria-hidden="true" />
              Patreon
              <span className="sr-only"> {t("newTab")}</span>
            </a>
            <Link
              href="/invite?ref=site-header"
              prefetch={false}
              data-track-location="header-menu"
              onClick={closeMenu}
              className="flex items-center justify-center gap-2 min-h-11 px-4 py-3 bg-amber hover:bg-amber-hot text-coal rounded-lg font-semibold transition-colors"
            >
              <FaDiscord className="w-4 h-4" aria-hidden="true" />
              {t("addToDiscord")}
            </Link>
          </div>
        </div>
      </aside>
    </>
  );
}
