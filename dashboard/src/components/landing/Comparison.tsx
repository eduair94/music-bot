import { cellValue, checkedDate, columnLabel, type CompareT } from "@/components/landing/compareCopy";
import SectionHeader from "@/components/landing/SectionHeader";
import { bots, homeColumns, type Bot, type Column } from "@/data/comparison";
import { Link } from "@/i18n/navigation";
import { useLocale, useTranslations } from "next-intl";

/*
 * Short version of /compare: the home columns of src/data/comparison.ts. Every
 * competitor value there carries its source; this table links to the list.
 */

// Bot name, then the home columns; sized so the longer Bypass values wrap to two lines at most.
const COLUMN_WIDTHS = ["w-[13%]", "w-[18%]", "w-[18%]", "w-[27%]", "w-[24%]"];

const linkClass =
  "text-dune underline decoration-line-strong underline-offset-4 transition-colors hover:text-cream hover:decoration-amber";

function CellValue({ t, bot, column }: { t: CompareT; bot: Bot; column: Column }) {
  const value = cellValue(t, bot, column);
  if (value === null) return <span className="text-dust">{t("notStated")}</span>;
  return <span className={bot.isBypass ? "text-cream" : "text-dune"}>{value}</span>;
}

export default function Comparison() {
  const t = useTranslations("landing.comparison");
  const tc = useTranslations("landing.compareData");
  const checked = checkedDate(useLocale(), "short");
  return (
    <section
      id="comparison"
      className="section-y bg-panel/40 border-y border-line"
      aria-labelledby="comparison-title"
    >
      <div className="shell-wide">
        <SectionHeader id="comparison-title" title={t("title")} lede={t("lede")} />

        {/* Desktop table */}
        <div className="hidden lg:block overflow-hidden rounded-2xl border border-line bg-panel">
          <table className="w-full table-fixed text-left">
            <caption className="sr-only">{t("caption")}</caption>
            <colgroup>
              {COLUMN_WIDTHS.map((width, i) => (
                <col key={i} className={width} />
              ))}
            </colgroup>
            <thead>
              <tr className="border-b border-line">
                <th scope="col" className="px-6 py-4 console-label font-normal">
                  {t("bot")}
                </th>
                {homeColumns.map((column) => (
                  <th key={column.key} scope="col" className="px-6 py-4 console-label font-normal">
                    {columnLabel(tc, column)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bots.map((bot) => (
                <tr
                  key={bot.id}
                  className={`border-b border-line last:border-0 ${bot.isBypass ? "bg-panel-raised" : ""}`}
                >
                  <th
                    scope="row"
                    className="px-6 py-5 align-baseline whitespace-nowrap font-display text-lg font-semibold text-cream"
                  >
                    {bot.name}
                  </th>
                  {homeColumns.map((column) => (
                    <td key={column.key} className="px-6 py-5 align-baseline text-pretty">
                      <CellValue t={tc} bot={bot} column={column} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Mobile: one block per bot, separated by rules */}
        <ul className="lg:hidden" role="list">
          {bots.map((bot) => (
            <li
              key={bot.id}
              className={`border-t border-line last:border-b py-6 ${bot.isBypass ? "-mx-[var(--gutter)] px-[var(--gutter)] bg-panel-raised" : ""}`}
            >
              <h3 className="font-display text-xl font-semibold text-cream">{bot.name}</h3>
              <dl className="mt-4 grid gap-3 sm:grid-cols-2 sm:gap-x-8 sm:gap-y-4">
                {homeColumns.map((column) => (
                  <div key={column.key}>
                    <dt className="console-label">{columnLabel(tc, column)}</dt>
                    <dd className="mt-1">
                      <CellValue t={tc} bot={bot} column={column} />
                    </dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>

        <p className="mt-6 text-sm text-dust">
          {t.rich("checked", {
            date: checked,
            sources: (chunks) => (
              <Link prefetch={false} href="/compare#sources" className={linkClass}>
                {chunks}
              </Link>
            ),
            full: (chunks) => (
              <Link prefetch={false} href="/compare" className={linkClass}>
                {chunks}
              </Link>
            ),
          })}
        </p>
      </div>
    </section>
  );
}
