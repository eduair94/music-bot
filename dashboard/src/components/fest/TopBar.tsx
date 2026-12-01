"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { signOut } from "next-auth/react";
import {
  Activity,
  BellRing,
  Bot,
  Check,
  ChevronDown,
  Crown,
  Disc3,
  KeyRound,
  Languages,
  LayoutGrid,
  LifeBuoy,
  ListMusic,
  LogOut,
  MessageSquare,
  Plus,
  Search,
  Server,
  Shield,
  SlidersHorizontal,
  User,
  type LucideIcon,
} from "lucide-react";
import LocaleSwitcher from "@/components/common/LocaleSwitcher";
import FeedbackTrigger from "@/components/feedback/FeedbackTrigger";
import { Link, usePathname } from "@/i18n/navigation";
import { TourButton } from "@/components/onboarding/tours/TourButton";
import { cx, Menu, MenuItem } from "./ui";

export interface SwitcherGuild {
  id: string;
  name: string;
  icon: string | null;
}

/** Four stage bars: the bill's mark. */
export function FestMark({ size = 28 }: { size?: number }) {
  const bars = ["#e8402a", "#2a5bd7", "#f5b700", "#1f9d55"];
  const h = [0.62, 1, 0.78, 0.5];
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" aria-hidden>
      {bars.map((c, i) => (
        <rect key={c} x={2 + i * 6.5} y={26 - 24 * h[i]} width="5" height={24 * h[i]} fill={c} />
      ))}
    </svg>
  );
}

function guildIcon(g: SwitcherGuild, size = 64): string | null {
  return g.icon ? `https://cdn.discordapp.com/icons/${g.id}/${g.icon}.png?size=${size}` : null;
}

export function GuildBadge({ guild, size = 24 }: { guild: SwitcherGuild; size?: number }) {
  const src = guildIcon(guild);
  const initials = guild.name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" width={size} height={size} className="shrink-0 rounded-[3px] border border-ink/20" />
  ) : (
    <span
      aria-hidden
      style={{ width: size, height: size, fontSize: size * 0.42 }}
      className="inline-flex shrink-0 items-center justify-center rounded-[3px] bg-ink font-bold text-stock"
    >
      {initials}
    </span>
  );
}

type GuildTabId = "fleet" | "player" | "permissions" | "settings" | "releases" | "activity";
type RootTabId = "servers" | "collections" | "releases" | "premium";

interface TabDef {
  /** Label key under dash.shell.tabs (and, for a server's sections, the hint under dash.shell.hints). */
  id: GuildTabId | RootTabId;
  href: string;
  icon: LucideIcon;
}

interface Tab {
  href: string;
  label: string;
  icon: LucideIcon;
  /** One line under the label in the phone section list. */
  hint?: string;
}

const GUILD_TABS: (TabDef & { id: GuildTabId })[] = [
  { id: "fleet", href: "", icon: LayoutGrid },
  { id: "player", href: "/player", icon: Disc3 },
  { id: "permissions", href: "/permissions", icon: KeyRound },
  { id: "settings", href: "/settings", icon: SlidersHorizontal },
  { id: "releases", href: "/releases", icon: BellRing },
  { id: "activity", href: "/activity", icon: Activity },
];

const ROOT_TABS: TabDef[] = [
  { id: "servers", href: "/servers", icon: Server },
  { id: "collections", href: "/collections", icon: ListMusic },
  { id: "releases", href: "/releases", icon: BellRing },
  { id: "premium", href: "/premium", icon: Crown },
];

export function TopBar({
  guilds,
  user,
  isOwner,
}: {
  guilds: SwitcherGuild[];
  user: { name: string; image: string | null };
  isOwner: boolean;
}) {
  const t = useTranslations("dash.shell");
  const pathname = usePathname() ?? "/";
  const m = pathname.match(/^\/servers\/([^/]+)/);
  const guildId = m?.[1];
  const current = guilds.find((g) => g.id === guildId);
  const base = guildId ? `/servers/${guildId}` : "";
  const tabs: Tab[] = guildId
    ? GUILD_TABS.map((tab) => ({ href: base + tab.href, icon: tab.icon, label: t(`tabs.${tab.id}`), hint: t(`hints.${tab.id}`) }))
    : ROOT_TABS.map((tab) => ({ href: tab.href, icon: tab.icon, label: t(`tabs.${tab.id}`) }));
  const isActive = (href: string) =>
    guildId && href === base ? pathname === base : pathname === href || pathname.startsWith(href + "/");

  const openSearch = () => window.dispatchEvent(new CustomEvent("fest:add-song"));

  return (
    <header className="sticky top-0 z-40 border-b-2 border-ink bg-stock/95 backdrop-blur-[2px] pt-[env(safe-area-inset-top,0px)]">
      <div className="flex h-16 items-center gap-3 px-4 sm:gap-4 sm:px-6">
        <Link href="/servers" className="flex shrink-0 items-center gap-2" aria-label={t("homeLabel")}>
          <FestMark />
          <span className="bill hidden text-[30px] sm:inline">Bypass</span>
        </Link>

        <Menu
          label={t("switchServer")}
          className="min-w-0"
          trigger={({ open, toggle, id }) => (
            <button
              type="button"
              onClick={toggle}
              aria-expanded={open}
              aria-controls={id}
              className="flex h-10 w-full max-w-[13rem] items-center gap-2 rounded-[4px] border border-ink px-2.5 text-sm font-semibold transition-colors hover:bg-ink hover:text-stock"
            >
              {current ? <GuildBadge guild={current} size={22} /> : null}
              <span className="truncate">{current?.name ?? t("yourServers")}</span>
              <ChevronDown size={14} className={cx("shrink-0 transition-transform", open && "rotate-180")} />
            </button>
          )}
        >
          {(close) => (
            <div className="max-h-[60vh] overflow-y-auto">
              {guilds.length === 0 ? (
                <p className="px-3 py-2 text-sm text-ink-3">{t("noServers")}</p>
              ) : (
                guilds.map((g) => (
                  <Link
                    key={g.id}
                    href={`/servers/${g.id}`}
                    onClick={close}
                    className={cx(
                      "flex items-center gap-2.5 px-3 py-2 text-sm transition-colors hover:bg-ink hover:text-stock",
                      g.id === guildId && "font-semibold",
                    )}
                  >
                    <GuildBadge guild={g} size={22} />
                    <span className="truncate">{g.name}</span>
                  </Link>
                ))
              )}
              <div className="my-1 border-t border-rule" />
              <Link href="/servers" onClick={close} className="flex items-center gap-2.5 px-3 py-2 text-sm transition-colors hover:bg-ink hover:text-stock">
                <Plus size={16} /> {t("addToServer")}
              </Link>
            </div>
          )}
        </Menu>

        <nav aria-label={t("sections")} className="hidden shrink-0 items-center gap-1 lg:flex">
          {tabs.map((tab) => (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={isActive(tab.href) ? "page" : undefined}
              className={cx(
                "rounded-[4px] px-3 py-2 text-sm font-semibold transition-colors",
                isActive(tab.href) ? "bg-ink text-stock" : "text-ink hover:bg-ink/[0.07]",
              )}
            >
              {tab.label}
            </Link>
          ))}
        </nav>

        <div className="ml-auto flex min-w-0 items-center justify-end gap-2 xl:flex-1">
          {guildId ? (
            <button
              type="button"
              onClick={openSearch}
              className="hidden h-10 w-[min(26rem,30vw)] min-w-40 items-center gap-2 rounded-[4px] border border-ink/30 bg-paper px-3 text-sm text-ink-3 transition-colors hover:border-ink md:flex lg:hidden xl:flex xl:w-full xl:max-w-[26rem]"
            >
              <Search size={16} />
              <span className="truncate">{t("searchSongs")}</span>
              <kbd className="ml-auto rounded-[3px] border border-ink/25 px-1.5 text-xs text-ink-2">/</kbd>
            </button>
          ) : null}
          {guildId ? (
            <button
              type="button"
              onClick={openSearch}
              aria-label={t("addSong")}
              className="flex h-10 w-10 items-center justify-center rounded-[4px] border border-ink md:hidden lg:flex xl:hidden"
            >
              <Search size={18} />
            </button>
          ) : null}

          <TourButton className="flex h-10 w-10 items-center justify-center rounded-[4px] border border-ink transition-colors hover:bg-ink hover:text-stock" />

          <FeedbackTrigger
            skin="fest"
            label={t("sendFeedback")}
            className="flex h-10 items-center gap-2 rounded-[4px] border border-ink px-2.5 text-sm font-semibold transition-colors hover:bg-ink hover:text-stock"
          >
            <MessageSquare size={16} aria-hidden />
            <span className="hidden xl:inline">{t("feedback")}</span>
          </FeedbackTrigger>

          <Menu
            label={t("account")}
            align="right"
            trigger={({ open, toggle, id }) => (
              <button
                type="button"
                onClick={toggle}
                aria-expanded={open}
                aria-controls={id}
                data-clarity-mask="True"
                className="flex h-10 items-center gap-2 rounded-[4px] border border-ink px-1.5 text-sm font-semibold transition-colors hover:bg-ink hover:text-stock sm:pr-3"
              >
                {user.image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={user.image} alt="" width={26} height={26} className="rounded-[3px]" />
                ) : (
                  <span className="flex h-[26px] w-[26px] items-center justify-center rounded-[3px] bg-stage-2 text-xs text-white">
                    {user.name.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <span className="hidden max-w-[8rem] truncate sm:inline">{user.name}</span>
              </button>
            )}
          >
            {(close) => (
              <>
                <MenuLink href="/profile" onClick={close} icon={<User size={16} />}>{t("menu.profile")}</MenuLink>
                <MenuLink href="/collections" onClick={close} icon={<ListMusic size={16} />}>{t("menu.collections")}</MenuLink>
                <MenuLink href="/releases" onClick={close} icon={<BellRing size={16} />}>{t("menu.releases")}</MenuLink>
                <MenuLink href="/premium" onClick={close} icon={<Crown size={16} />}>{t("menu.premium")}</MenuLink>
                <MenuLink href="/my-bots" onClick={close} icon={<Bot size={16} />}>{t("menu.ownBots")}</MenuLink>
                <MenuLink href="/help" onClick={close} icon={<LifeBuoy size={16} />}>{t("menu.help")}</MenuLink>
                {/* Owner-only tool: stays in English. */}
                {isOwner ? <MenuLink href="/admin" onClick={close} icon={<Shield size={16} />}>Owner console</MenuLink> : null}
                <div className="my-1 border-t border-rule" />
                <MenuLanguage />
                <div className="my-1 border-t border-rule" />
                <MenuItem onSelect={() => void signOut({ callbackUrl: "/" })}>
                  <LogOut size={16} /> {t("menu.signOut")}
                </MenuItem>
              </>
            )}
          </Menu>
        </div>
      </div>

      {/* Below lg: the account tabs share the row in equal parts (2x2 on narrow phones); a
          server's sections collapse into one row naming the current one. */}
      {guildId ? (
        <SectionSwitcher tabs={tabs} isActive={isActive} pathname={pathname} />
      ) : (
        <nav aria-label={t("sections")} className="grid grid-cols-2 gap-1 border-t border-rule px-4 py-1.5 min-[440px]:grid-cols-4 lg:hidden">
          {tabs.map((tab) => (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={isActive(tab.href) ? "page" : undefined}
              className={cx(
                "flex min-w-0 items-center justify-center rounded-[4px] px-2 py-1.5 text-sm font-semibold transition-colors",
                isActive(tab.href) ? "bg-ink text-stock" : "text-ink hover:bg-ink/[0.07]",
              )}
            >
              <span className="truncate">{tab.label}</span>
            </Link>
          ))}
        </nav>
      )}
    </header>
  );
}

/**
 * Phone and tablet section nav for a server: one full-width row naming where
 * you are, opening into the full list (icon, label, one-line hint) over the
 * page. Fits any number of sections and any label length without scrolling.
 */
function SectionSwitcher({
  tabs,
  isActive,
  pathname,
}: {
  tabs: Tab[];
  isActive: (href: string) => unknown;
  pathname: string;
}) {
  const t = useTranslations("dash.shell");
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const current = tabs.find((t) => isActive(t.href)) ?? tabs[0];
  const Icon = current.icon;

  // Navigating closes the list.
  useEffect(() => setOpen(false), [pathname]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={wrap} className="relative border-t border-rule lg:hidden">
      <button
        ref={button}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={id}
        className="flex h-11 w-full items-center gap-2.5 px-4 text-left transition-colors hover:bg-ink/[0.04]"
      >
        <Icon size={17} aria-hidden className="shrink-0" />
        <span className="min-w-0 truncate text-[15px] font-semibold">{current.label}</span>
        <span className="ml-auto flex shrink-0 items-center gap-1.5 text-[13px] font-semibold text-ink-2">
          {open ? t("close") : t("allSections")}
          <ChevronDown size={16} aria-hidden className={cx("transition-transform duration-200 ease-out", open && "rotate-180")} />
        </span>
      </button>

      <div
        id={id}
        className={cx(
          "absolute inset-x-0 top-full grid bg-stock shadow-[0_18px_32px_-20px_rgb(21_21_21/0.5)]",
          "transition-[grid-template-rows,visibility] duration-[260ms] ease-[cubic-bezier(0.16,1,0.3,1)]",
          open ? "visible grid-rows-[1fr] border-b-2 border-ink" : "invisible grid-rows-[0fr]",
        )}
      >
        <nav aria-label={t("sections")} className="min-h-0 overflow-hidden">
          <ul className="border-t border-rule px-2 py-1.5">
            {tabs.map((tab) => {
              const active = Boolean(isActive(tab.href));
              const TabIcon = tab.icon;
              return (
                <li key={tab.href}>
                  <Link
                    href={tab.href}
                    onClick={() => setOpen(false)}
                    aria-current={active ? "page" : undefined}
                    className={cx(
                      "flex items-center gap-3 rounded-[4px] px-2.5 py-2.5 transition-colors",
                      active ? "bg-ink text-stock" : "text-ink hover:bg-ink/[0.07]",
                    )}
                  >
                    <TabIcon size={18} aria-hidden className="shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-semibold leading-tight">{tab.label}</span>
                      {tab.hint ? (
                        <span className={cx("mt-0.5 block truncate text-[13px]", active ? "text-stock/75" : "text-ink-2")}>
                          {tab.hint}
                        </span>
                      ) : null}
                    </span>
                    {active ? <Check size={16} aria-hidden className="shrink-0" /> : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>
    </div>
  );
}

/**
 * The language picker as a row of the account menu (the menu opens on every
 * screen size, so this covers phones too): globe icon, the current language's
 * own name, a caret. A native <select>, so it stays usable at 320px.
 */
function MenuLanguage() {
  return (
    <div className="relative flex items-center gap-2.5 px-3 text-sm text-ink transition-colors focus-within:bg-ink focus-within:text-stock hover:bg-ink hover:text-stock">
      <Languages size={16} aria-hidden className="shrink-0" />
      <LocaleSwitcher
        tone="light"
        showIcon={false}
        className="flex min-w-0 flex-1"
        selectClassName="w-full min-w-0 truncate py-2 !ps-0 !pe-6 text-sm focus:outline-none"
      />
      <ChevronDown size={14} aria-hidden className="pointer-events-none absolute end-3 shrink-0" />
    </div>
  );
}

function MenuLink({ href, onClick, icon, children }: { href: string; onClick: () => void; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      onClick={onClick}
      role="menuitem"
      className="flex items-center gap-2.5 px-3 py-2 text-sm text-ink transition-colors hover:bg-ink hover:text-stock"
    >
      {icon}
      {children}
    </Link>
  );
}
