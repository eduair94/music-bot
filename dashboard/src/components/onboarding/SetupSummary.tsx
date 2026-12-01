"use client";

/**
 * The summary before Apply: what members will be able to do (plain lines from
 * describePreset), any cautions (each with its two ways out; they never block
 * Apply), and the settings that change, before → after.
 *
 * The diff is previewed in the browser with the same shared `buildApply` the
 * server runs, on the same defaults-merged settings document (`SetupState.base`
 * from GET /setup), so it shows exactly what Apply will write and says so when
 * Apply would change nothing. GET /setup sends that document with the rest of
 * the state, so there is no separate loading phase; only if it is missing
 * (null) does the list show what will be set, without the "before" side.
 */
import { ArrowRight, Check, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import type { SetupState } from "@/lib/quick-setup";
import { PERMISSION_LIMITS } from "../../../../shared/permissions";
import { buildApply, describePreset, diffForSummary, setupWarnings, type QuickSetupInput } from "../../../../shared/quickSetup";
import { Button } from "../fest/ui";
import { formatValue, isChangeKey, type ValueNames } from "./strings";

type Doc = Record<string, unknown>;

export function SetupSummary({
  input,
  data,
  base,
  names,
  onPickRole,
  onUseFriends,
}: {
  input: QuickSetupInput;
  data: SetupState;
  /** The settings document the diff compares with (`SetupState.base`); null only when the server didn't send it. */
  base: Doc | null;
  names: ValueNames;
  onPickRole: () => void;
  onUseFriends: () => void;
}) {
  const t = useTranslations("onboarding");
  const lines = describePreset(input.preset);

  // A role missing from the list has an unknown count, never 0.
  const chosen = input.djRoleId ? data.roles.find((r) => r.id === input.djRoleId) : undefined;
  const warnings = setupWarnings(input, {
    // A DJ role that was deleted or that nobody has doesn't count (computed on the server: hasLiveDjRole).
    currentHasDjRole: data.liveDjRole,
    chosenRoleCount: chosen ? chosen.count : null,
  });

  const result = buildApply(base ?? {}, input, { surface: "web", userId: "preview", now: new Date() });
  const changes = result.noop ? [] : diffForSummary(base ?? {}, result.set);

  // The chosen role, when it isn't a DJ role yet: added, or skipped at the DJ role cap.
  let roleLine: string | null = null;
  if (!result.noop && input.djRoleId && !data.current.djRoles.includes(input.djRoleId)) {
    const name = chosen?.name ?? input.djRoleId;
    const added = base ? result.config.djRoles.includes(input.djRoleId) : data.current.djRoles.length < PERMISSION_LIMITS.djRoles;
    roleLine = added ? t("summary.djRoleAdded", { name }) : t("summary.djRoleCap", { name });
  }

  return (
    <div className="space-y-7">
      <section aria-labelledby="setup-members">
        <h3 id="setup-members" className="text-[15px] font-semibold text-ink">
          {t("summary.members")}
        </h3>
        <ul className="mt-2.5 space-y-2">
          {lines.map((key) => (
            <li key={key} className="flex gap-2.5 text-[15px] leading-snug text-ink">
              <Check size={18} strokeWidth={2.4} className="mt-px shrink-0" aria-hidden />
              {t(`summaryLines.${key}`)}
            </li>
          ))}
        </ul>
      </section>

      {warnings.length ? (
        <section aria-labelledby="setup-warnings">
          <h3 id="setup-warnings" className="text-[15px] font-semibold text-ink">
            {t("summary.warnings")}
          </h3>
          <ul className="mt-2.5 space-y-2.5">
            {warnings.map((w) => (
              <li key={w} className="dashed rounded-[4px] bg-paper/70 p-3.5 text-ink">
                <p className="flex gap-2.5 text-[14px] leading-snug">
                  <TriangleAlert size={18} className="mt-px shrink-0" aria-hidden />
                  {t(`warnings.${w}.text`)}
                </p>
                <div className="mt-3 flex flex-wrap gap-2 sm:pl-7">
                  <Button size="sm" variant="outline" onClick={onPickRole}>
                    {t(`warnings.${w}.pick`)}
                  </Button>
                  <Button size="sm" variant="ghost" className="underline underline-offset-2" onClick={onUseFriends}>
                    {t(`warnings.${w}.friends`)}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="setup-changes">
        <h3 id="setup-changes" className="text-[15px] font-semibold text-ink">
          {t("summary.changes")}
        </h3>
        {result.noop ? (
          <p className="mt-2 text-[14px] text-ink-2">{t("summary.noop")}</p>
        ) : (
          <>
            {!base ? <p className="mt-2 text-[13px] text-ink-3">{t("summary.previewUnavailable")}</p> : null}
            {changes.length || roleLine ? (
            <ul className="mt-2 divide-y divide-rule border-y border-rule">
              {roleLine ? (
                <li className="grid gap-0.5 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-baseline sm:gap-6">
                  <span className="text-[14px] font-semibold text-ink">{t("summary.djRoles")}</span>
                  <span className="text-[14px] text-ink-2">{roleLine}</span>
                </li>
              ) : null}
              {changes.map((change) => (
                <li key={change.key} className="grid gap-0.5 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-baseline sm:gap-6">
                  <span className="text-[14px] font-semibold text-ink">{isChangeKey(change.key) ? t(`changes.${change.key}`) : change.key}</span>
                  <span className="flex flex-wrap items-center gap-x-1.5 text-[14px] text-ink-2">
                    {base ? (
                      <>
                        <span className="sr-only">{t("summary.from")}</span>
                        <span className="text-ink-3">{formatValue(change.key, change.before, names, t)}</span>
                        <ArrowRight size={14} className="shrink-0 text-ink-3" aria-hidden />
                        <span className="sr-only">{t("summary.to")}</span>
                      </>
                    ) : null}
                    <span className="font-semibold text-ink">{formatValue(change.key, change.after, names, t)}</span>
                  </span>
                </li>
              ))}
            </ul>
            ) : (
              <p className="mt-2 text-[14px] text-ink-2">{t("summary.noChanges")}</p>
            )}
          </>
        )}
      </section>
    </div>
  );
}
