"use client";

import LocaleSwitcher from "@/components/common/LocaleSwitcher";
import { FestMark } from "@/components/fest/FestMark";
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
  { href: "/compare", id: "compare" },
  { href: "/support", id: "support" },
] as const;

/** Drawer-only links: the bar keeps to the four the comp names. */
const MENU_ONLY = [
  { href: "/install", id: "install" },
  { href: "/dashboard", id: "dashboard" },
] as const;

const navLink =
  "inline-flex min-h-11 items-center px-3 text-[15px] font-medium text-ink-2 underline-offset-[6px] decoration-2 transition-colors hover:text-ink hover:underline aria-[current=page]:text-ink aria-[current=page]:underline";

/**
 * The site bar, printed like the panel's: stock ground, wordmark left, four
 * links, Log in, the ink Add to Discord, and a 2px ink rule under it all.
 */
export default function Header() {
  const t = useTranslations("landing.client.header");
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const pathname = usePathname();
  const menuId = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  // Deep links like /#pricing: correct the jump once the lazily rendered sections have real heights.
  useEffect(() => settleHashScroll(), [pathname]);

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
      <header className="sticky top-0 z-50 border-b-2 border-ink bg-stock">
        <div className="shell-wide">
          <nav className="flex h-[var(--header-h)] items-center gap-4 lg:gap-8" aria-label={t("primaryNav")}>
            <Link prefetch={false} href="/" className="flex shrink-0 items-center gap-2.5 rounded-[2px]" aria-label={t("home")}>
              <FestMark size={30} />
              <span className="bill text-[34px] leading-none" aria-hidden="true">
                Bypass
              </span>
            </Link>

            <ul className="hidden items-center gap-1 lg:flex">
              {NAV_LINKS.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    prefetch={false}
                    aria-current={pathname === link.href ? "page" : undefined}
                    className={navLink}
                  >
                    {t(`nav.${link.id}`)}
                  </Link>
                </li>
              ))}
            </ul>

            <div className="ms-auto flex items-center gap-2 sm:gap-3">
              {/* Icon-only on the bar: the select spans the box, its text transparent; the open list keeps its colours. */}
              <LocaleSwitcher
                tone="light"
                className="hidden text-ink-2 hover:text-ink lg:inline-flex [&_svg]:start-3"
                selectClassName="h-11 w-11 rounded-[4px] text-sm text-transparent hover:bg-ink/[0.06] transition-colors"
              />
              <Link href="/login" prefetch={false} className={`${navLink} hidden sm:inline-flex`}>
                {t("nav.login")}
              </Link>
              <Link
                href="/invite?ref=site-header"
                prefetch={false}
                data-track-location="header"
                className="hidden h-11 items-center gap-2.5 rounded-[4px] bg-ink px-4 text-[15px] font-semibold text-stock transition-colors hover:bg-ink-2 sm:inline-flex"
              >
                <FaDiscord className="h-5 w-5" aria-hidden="true" />
                {t("addToDiscord")}
              </Link>

              <button
                ref={toggleRef}
                type="button"
                onClick={() => setIsMenuOpen((open) => !open)}
                className="-me-2 inline-flex h-11 w-11 items-center justify-center rounded-[4px] text-ink hover:bg-ink/[0.06] lg:hidden"
                aria-label={isMenuOpen ? t("closeMenu") : t("openMenu")}
                aria-expanded={isMenuOpen}
                aria-controls={menuId}
              >
                <Menu className="h-6 w-6" aria-hidden="true" />
              </button>
            </div>
          </nav>
        </div>
      </header>

      {/* Mobile overlay */}
      <div
        className={`fixed inset-0 z-[55] bg-ink/40 transition-opacity duration-200 motion-reduce:transition-none lg:hidden ${
          isMenuOpen ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
        onClick={closeMenu}
        aria-hidden="true"
      />

      {/* Mobile drawer: a printed sheet from the right edge, under the thumb. */}
      <aside
        id={menuId}
        role="dialog"
        aria-modal="true"
        aria-label={t("siteMenu")}
        inert={!isMenuOpen}
        className={`fest !min-h-0 fixed inset-y-0 end-0 z-[60] w-80 max-w-[88vw] border-s-2 border-ink transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none lg:hidden ${
          isMenuOpen ? "translate-x-0" : "translate-x-full rtl:-translate-x-full"
        }`}
      >
        <div className="flex h-full flex-col">
          <div className="flex h-[var(--header-h)] items-center justify-between border-b-2 border-ink px-5">
            <Link prefetch={false} href="/" className="flex items-center gap-2.5 rounded-[2px]" onClick={closeMenu} aria-label={t("home")}>
              <FestMark size={26} />
              <span className="bill text-[30px] leading-none" aria-hidden="true">
                Bypass
              </span>
            </Link>
            <button
              ref={closeRef}
              type="button"
              onClick={closeMenu}
              className="-me-2 inline-flex h-11 w-11 items-center justify-center rounded-[4px] text-ink hover:bg-ink/[0.06]"
              aria-label={t("closeMenu")}
            >
              <X className="h-6 w-6" aria-hidden="true" />
            </button>
          </div>

          <nav className="flex-1 overflow-y-auto px-5 py-3" aria-label={t("mobileNav")}>
            <ul className="divide-y divide-rule">
              {[...NAV_LINKS, ...MENU_ONLY].map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    prefetch={false}
                    onClick={closeMenu}
                    aria-current={pathname === link.href ? "page" : undefined}
                    className="bill flex min-h-14 items-center text-[28px] text-ink aria-[current=page]:underline decoration-2 underline-offset-4"
                  >
                    {t(`nav.${link.id}`)}
                  </Link>
                </li>
              ))}
              <li>
                <Link href="/login" prefetch={false} onClick={closeMenu} className="bill flex min-h-14 items-center text-[28px] text-ink">
                  {t("nav.login")}
                </Link>
              </li>
            </ul>
          </nav>

          <div className="space-y-3 border-t border-rule p-5">
            <Link
              href="/invite?ref=site-header"
              prefetch={false}
              data-track-location="header-menu"
              onClick={closeMenu}
              className="flex min-h-12 items-center justify-center gap-2.5 rounded-[4px] bg-blurple px-4 font-semibold text-white transition-colors hover:bg-blurple-deep"
            >
              <FaDiscord className="h-5 w-5" aria-hidden="true" />
              {t("addToDiscord")}
            </Link>
            <div className="grid grid-cols-2 gap-3">
              <LocaleSwitcher
                tone="light"
                className="flex w-full text-ink"
                selectClassName="w-full min-h-11 rounded-[4px] border border-ink text-sm font-semibold"
              />
              <a
                href={PATREON_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-11 items-center justify-center gap-2 rounded-[4px] border border-ink px-3 text-sm font-semibold text-ink transition-colors hover:bg-ink hover:text-stock"
              >
                <FaPatreon className="h-4 w-4" aria-hidden="true" />
                Patreon
                <span className="sr-only"> {t("newTab")}</span>
              </a>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
