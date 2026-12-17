/**
 * Home-page overview of the command set: every category with its size, what it
 * covers, and a few commands from it. The searchable list of all commands lives
 * on /commands.
 */

import CommandText from "@/components/landing/CommandText";
import SectionHeader from "@/components/landing/SectionHeader";
import { COMMAND_COUNT, commands, type CommandCategory } from "@/data/commands";
import { Link } from "@/i18n/navigation";
import { useTranslations } from "next-intl";

/** A few per category, chosen not to repeat the commands Features already shows. */
const EXAMPLES: Record<CommandCategory, string[]> = {
  Music: ["/play_spotify", "/playnow", "/play_file"],
  Playlists: ["/collections save", "/playlists play", "/releases follow"],
  Queue: ["/jump", "/previous", "/queuemanage removedupes"],
  Controls: ["/pause", "/seek", "/loop"],
  Filters: ["/effects vaporwave", "/effects lofi", "/effects karaoke"],
  Info: ["/info song", "/stats history", "/stats leaderboard"],
  Community: ["/rank", "/ticket panel", "/giveaway start"],
  AI: ["/talk", "/character create", "/imagine song"],
  Utility: ["/help", "/ping", "/dashboard"],
  Settings: ["/settings djrole", "/settings voicechannels", "/settings blacklist"],
  Moderation: ["/ban", "/warn", "/mod lockdown"],
  Premium: ["/premium status", "/patreon status", "/patreon sync"],
  Economy: ["/fish", "/blackjack", "/eco market"],
};

const groups = (Object.keys(EXAMPLES) as CommandCategory[]).map((category) => ({
  category,
  count: commands.filter((c) => c.category === category).length,
  // Only names that exist in the catalogue, so a renamed command drops out instead of lying.
  examples: EXAMPLES[category].filter((name) => commands.some((c) => c.name === name)),
}));

export default function CommandIndex() {
  const t = useTranslations("landing");
  // Category names and descriptions: the commands catalog's copy.
  const tc = useTranslations("commandsData.client.categories");
  return (
    <section id="commands" className="section-y bg-panel/40 border-y border-line" aria-labelledby="commands-title">
      <div className="shell-wide">
        <SectionHeader
          id="commands-title"
          title={t("client.commands.title")}
          lede={t("commandIndex.lede", { commandCount: COMMAND_COUNT, groupCount: groups.length })}
        />

        {/* One panel cut into cells: the 1px gaps show the line colour behind them.
            Each cell is a three-row subgrid, so names, descriptions and command
            lists start on the same line across a row. Nine groups fill three
            rows of three; in two columns the last one takes the whole row, so
            no empty cell shows the line colour. */}
        <ul
          className="grid gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-3"
          role="list"
        >
          {groups.map((group) => (
            <li
              key={group.category}
              className="row-span-3 grid grid-rows-subgrid gap-y-0 bg-panel p-6 sm:max-lg:last:odd:col-span-2"
            >
              <div className="flex items-baseline justify-between gap-4">
                <h3 className="font-display text-lg font-semibold text-cream">{tc(`${group.category}.name`)}</h3>
                <span className="font-mono text-sm text-dust">
                  {group.count}
                  <span className="sr-only"> {t("commandIndex.countSr", { count: group.count })}</span>
                </span>
              </div>
              <p className="mt-2 text-sm text-dune leading-relaxed text-balance">
                {tc(`${group.category}.description`)}
              </p>
              <ul className="mt-5 space-y-1.5 text-sm text-cream/80" role="list">
                {group.examples.map((name) => (
                  <li key={name}>
                    <CommandText>{name}</CommandText>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>

        <Link prefetch={false}
          href="/commands"
          className="mt-8 inline-flex h-11 items-center rounded-lg border border-line-strong px-5 text-sm font-semibold text-cream transition-colors hover:border-amber/60"
        >
          {t("commandIndex.browseAll", { count: COMMAND_COUNT })}
        </Link>
      </div>
    </section>
  );
}
