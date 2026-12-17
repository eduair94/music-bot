"use client";

import SectionHeader from "@/components/landing/SectionHeader";
import {
  categories,
  commands,
  localizeUsage,
  type CommandCategory,
} from "@/data/commands";
import { Link } from "@/i18n/navigation";
import { useTranslations } from "next-intl";
import { track } from "@/lib/analytics/track";
import { Check, Copy } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";

const iconProps = {
  className: "w-5 h-5",
  fill: "none",
  stroke: "currentColor",
  viewBox: "0 0 24 24",
  "aria-hidden": true as const,
};

const CategoryIcons: Record<CommandCategory, React.ReactNode> = {
  Music: (
    <svg {...iconProps}>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3" />
    </svg>
  ),
  Playlists: (
    <svg {...iconProps}>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
    </svg>
  ),
  Queue: (
    <svg {...iconProps}>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 10h16M4 14h16M4 18h16" />
    </svg>
  ),
  Controls: (
    <svg {...iconProps}>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  ),
  Filters: (
    <svg {...iconProps}>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4" />
    </svg>
  ),
  Info: (
    <svg {...iconProps}>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  ),
  Community: (
    <svg {...iconProps}>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
    </svg>
  ),
  AI: (
    <svg {...iconProps}>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
    </svg>
  ),
  Utility: (
    <svg {...iconProps}>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  ),
  Settings: (
    <svg {...iconProps}>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  ),
  Moderation: (
    <svg {...iconProps}>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
    </svg>
  ),
  Premium: (
    <svg {...iconProps}>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z" />
    </svg>
  ),
  Economy: (
    <svg {...iconProps}>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  ),
};

const TIPS = ["quickPlay", "buttons", "stackFilters"] as const;

const VOICE_CATEGORIES: readonly string[] = ["Music", "Queue", "Controls", "Filters"];

const kbd = (chunks: React.ReactNode) => <code className="kbd">{chunks}</code>;

const categoryCounts = Object.fromEntries(
  categories.map((c) => [c, c === "All" ? commands.length : commands.filter((x) => x.category === c).length])
) as Record<(typeof categories)[number], number>;

function toSlug(name: string) {
  return name.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();
}

interface CommandsProps {
  headingLevel?: "h1" | "h2";
  /**
   * Command → slug of its manual page (/commands/<slug>), from data/commandDocs.ts.
   * Passed in by the server page so the manual text never ships in this bundle.
   * Subcommand rows ("/effects nightcore") link to their command's page.
   */
  pages?: Record<string, string>;
}

export default function Commands({ headingLevel = "h2", pages = {} }: CommandsProps) {
  const t = useTranslations("landing.client.commands");
  // Command descriptions, category names and usage placeholders: the commands catalog's client copy.
  const tc = useTranslations("commandsData.client");
  // Keep the outline sequential whether the section title is h1 (/commands) or h2 (home).
  const SubHeading = headingLevel === "h1" ? "h2" : "h3";
  const MinorHeading = headingLevel === "h1" ? "h3" : "h4";
  const [activeCategory, setActiveCategory] = useState<(typeof categories)[number]>("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedCommand, setExpandedCommand] = useState<string | null>(null);
  const searchId = useId();
  const listId = useId();
  const tipsId = useId();

  // The reader's language: what is shown is what the search matches.
  const localized = useMemo(
    () =>
      commands.map((cmd) => ({
        ...cmd,
        description: tc(`commands.${cmd.id}`),
        usage: localizeUsage(cmd.usage, (key) => tc(`args.${key}`)),
      })),
    [tc]
  );

  const filteredCommands = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return localized.filter((cmd) => {
      const matchesCategory = activeCategory === "All" || cmd.category === activeCategory;
      if (!matchesCategory) return false;
      if (!q) return true;
      return (
        cmd.name.toLowerCase().includes(q) ||
        cmd.description.toLowerCase().includes(q) ||
        cmd.usage.toLowerCase().includes(q)
      );
    });
  }, [localized, activeCategory, searchQuery]);

  // One command_search per pause in typing: how long the query was and whether it found anything.
  const resultCount = filteredCommands.length;
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) return;
    const timer = window.setTimeout(() => track("command_search", { length: q.length, results: resultCount }), 900);
    return () => window.clearTimeout(timer);
  }, [searchQuery, resultCount]);

  const resetFilters = () => {
    setSearchQuery("");
    setActiveCategory("All");
  };

  return (
    <section id="commands" className="section-y bg-panel/40 border-y border-line" aria-labelledby="commands-title">
      <div className="shell-wide">
        <SectionHeader
          id="commands-title"
          as={headingLevel}
          title={t("title")}
          lede={t("lede")}
        />

        {/* Search */}
        <div className="mb-6">
          <label htmlFor={searchId} className="sr-only">
            {t("searchLabel")}
          </label>
          <div className="relative">
            <span className="absolute left-4 top-1/2 -translate-y-1/2 font-mono text-amber-deep" aria-hidden="true">
              $
            </span>
            <input
              id={searchId}
              type="search"
              placeholder={t("searchPlaceholder")}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              aria-controls={listId}
              className="w-full pl-10 pr-12 py-4 bg-panel border border-line-strong rounded-xl font-mono text-cream placeholder:text-dust focus:border-amber/70 transition-colors [&::-webkit-search-cancel-button]:hidden"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-2.5 text-dust hover:text-cream transition-colors rounded-md"
                aria-label={t("clearSearch")}
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            )}
          </div>
        </div>

        {/* Category pills */}
        <div className="mb-8">
          <div className="flex gap-2 flex-wrap" role="group" aria-label={t("filterByCategory")}>
            {categories.map((category) => {
              const isActive = activeCategory === category;
              return (
                <button
                  key={category}
                  type="button"
                  onClick={() => setActiveCategory(category)}
                  aria-pressed={isActive}
                  className={`min-h-11 px-4 py-2 rounded-lg font-medium text-sm transition-colors flex items-center gap-2 border ${
                    isActive
                      ? "bg-amber text-coal border-amber font-semibold"
                      : "bg-panel text-dune border-line-strong hover:border-amber/60 hover:text-cream"
                  }`}
                >
                  {category !== "All" && (
                    <span className={isActive ? "text-coal" : "text-amber"}>{CategoryIcons[category]}</span>
                  )}
                  {tc(`categories.${category}.name`)}
                  <span className={`font-mono text-xs ${isActive ? "text-coal/70" : "text-dust"}`}>
                    {categoryCounts[category]}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-4 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 text-sm">
            <p className="text-dune">{tc(`categories.${activeCategory}.description`)}</p>
            <p className="font-mono text-dune" aria-live="polite" aria-atomic="true">
              {searchQuery ? t("matches", { count: filteredCommands.length, query: searchQuery }) : null}
            </p>
          </div>
        </div>

        {/* Results take the first eight columns; the notes sit under the lede in the last four. */}
        <div className="grid gap-x-8 gap-y-16 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-8">
            {/* Command list */}
            <div>
              {filteredCommands.length > 0 ? (
                <ul id={listId} className="grid grid-cols-1 gap-2" role="list">
                  {filteredCommands.map((cmd) => {
                    const isExpanded = expandedCommand === cmd.name;
                    const panelId = `cmd-${toSlug(cmd.name)}`;
                    const pageSlug = pages[cmd.name] ?? pages[cmd.name.split(" ")[0]];

                    return (
                      <li
                        key={cmd.name}
                        className={`console-panel rounded-xl transition-colors duration-200 [content-visibility:auto] [contain-intrinsic-size:auto_88px] ${
                          isExpanded ? "border-amber/50" : "hover:border-line-strong"
                        }`}
                      >
                        {/* The toggle covers the row; the name link sits above it, since a link can't live inside a button. */}
                        <div className="relative">
                          <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4 p-4">
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-3 mb-1 flex-wrap">
                                {pageSlug ? (
                                  <Link
                                    href={`/commands/${pageSlug}`}
                                    prefetch={false}
                                    className="relative z-10 text-amber font-mono font-bold underline decoration-amber/30 underline-offset-4 transition-colors hover:decoration-amber"
                                  >
                                    {cmd.name}
                                  </Link>
                                ) : (
                                  <code className="text-amber font-mono font-bold">{cmd.name}</code>
                                )}
                                <span className="px-2 py-0.5 font-mono text-[10px] tracking-widest uppercase rounded bg-panel-raised text-dune border border-line">
                                  {tc(`categories.${cmd.category}.name`)}
                                </span>
                                {cmd.isNew && (
                                  <span className="px-2 py-0.5 font-mono text-[10px] tracking-widest rounded bg-signal/15 text-signal border border-signal/30">
                                    {t("badges.new")}
                                  </span>
                                )}
                                {cmd.isPremium && (
                                  <span className="px-2 py-0.5 font-mono text-[10px] tracking-widest rounded bg-amber/15 text-amber border border-amber/30">
                                    {t("badges.premium")}
                                  </span>
                                )}
                                {cmd.adminOnly && (
                                  <span className="px-2 py-0.5 font-mono text-[10px] tracking-widest rounded bg-panel-raised text-dust border border-line-strong">
                                    {t("badges.admin")}
                                  </span>
                                )}
                              </div>
                              <p className="text-dune text-sm">{cmd.description}</p>
                            </div>

                            <div className="flex shrink-0 items-center gap-2 sm:justify-end">
                              <code className="kbd inline-block max-w-full max-sm:whitespace-normal!">{cmd.usage}</code>
                              <CopyCommand command={cmd.name} />
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setExpandedCommand(isExpanded ? null : cmd.name)}
                            aria-expanded={isExpanded}
                            aria-controls={panelId}
                            className="absolute inset-0 w-full rounded-xl"
                          >
                            <span className="sr-only">{t("howToUseCommand", { command: cmd.name })}</span>
                          </button>
                        </div>

                        {/* Rendered only when open: keeps 80+ rows of boilerplate out of the HTML and RSC payload. */}
                        {isExpanded && (
                          <div id={panelId} className="mx-4 mb-4 pt-4 border-t border-line">
                            <div className="flex items-start gap-3">
                              <div className="p-2 rounded-lg bg-amber/10 text-amber border border-amber/20">
                                {CategoryIcons[cmd.category]}
                              </div>
                              <div className="flex-1">
                                <SubHeading className="text-cream font-medium mb-1">{t("howToUse")}</SubHeading>
                                <p className="text-dune text-sm">
                                  {t.rich("typeUsage", {
                                    usage: cmd.usage,
                                    code: (chunks) => (
                                      <code className="kbd inline-block max-w-full max-sm:whitespace-normal!">{chunks}</code>
                                    ),
                                  })}{" "}
                                  {VOICE_CATEGORIES.includes(cmd.category) ? t("joinVoiceFirst") : ""}
                                </p>
                                {cmd.isPremium && (
                                  <p className="text-amber text-sm mt-2">
                                    {cmd.name.startsWith("/premium") ? t("premiumFounder") : t("premiumAccess")}
                                  </p>
                                )}
                                {cmd.adminOnly && (
                                  <p className="text-dune text-sm mt-2">
                                    {t("needsAdmin")}
                                  </p>
                                )}
                                {pageSlug && (
                                  <p className="text-sm mt-2">
                                    <Link
                                      href={`/commands/${pageSlug}`}
                                      prefetch={false}
                                      className="text-dune underline decoration-line-strong underline-offset-4 transition-colors hover:text-cream hover:decoration-amber"
                                    >
                                      {t("fullGuide", { command: cmd.name.split(" ")[0] })}
                                    </Link>
                                  </p>
                                )}
                              </div>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="text-center py-16 console-panel rounded-xl" role="status">
                  <p className="font-mono text-dust mb-4">{t("empty.signal")}</p>
                  <SubHeading className="font-display text-xl font-semibold text-cream mb-2">{t("empty.title")}</SubHeading>
                  <p className="text-dune mb-6">{t("empty.body")}</p>
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="px-6 py-3 bg-amber hover:bg-amber-hot text-coal rounded-lg font-semibold transition-colors"
                  >
                    {t("empty.reset")}
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Quick tips */}
          <aside className="lg:col-span-4" aria-labelledby={tipsId}>
            <div className="rounded-2xl border border-line bg-panel p-6 lg:sticky lg:top-28">
              <SubHeading id={tipsId} className="font-display text-xl font-semibold text-cream">
                {t("notesTitle")}
              </SubHeading>
              <ul className="mt-6 grid gap-6" role="list">
                {TIPS.map((tip) => (
                  <li key={tip}>
                    <MinorHeading className="font-medium text-cream mb-1">{t(`tips.${tip}.title`)}</MinorHeading>
                    <p className="text-dune text-sm leading-relaxed">{t.rich(`tips.${tip}.body`, { code: kbd })}</p>
                  </li>
                ))}
              </ul>
            </div>
          </aside>
        </div>
      </div>
    </section>
  );
}

/**
 * Copies the command name ("/play") to paste into Discord. Sits above the row's
 * expand toggle (z-10), so a press copies instead of expanding.
 */
function CopyCommand({ command }: { command: string }) {
  const t = useTranslations("landing.client.commands");
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
    } catch {
      return;
    }
    track("command_copy", { command });
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1600);
  };
  return (
    <button
      type="button"
      onClick={copy}
      className="relative z-10 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[4px] border border-ink text-ink transition-colors hover:bg-ink hover:text-stock"
    >
      {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
      <span className="sr-only">{t("copyCommand", { command })}</span>
      <span className="sr-only" aria-live="polite">
        {copied ? t("copied", { command }) : ""}
      </span>
    </button>
  );
}
