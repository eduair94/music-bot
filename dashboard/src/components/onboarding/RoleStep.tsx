"use client";

/**
 * Step 2 (Community and DJs only): which role the DJs have. Uses the
 * Permissions page's searchable RolePicker, with each role's member count
 * when Discord gave one. A role is only ever added; DJ roles the server
 * already has stay DJ roles.
 */
import { TriangleAlert } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { GuildRole } from "@/lib/dash/types";
import type { SetupRole } from "@/lib/quick-setup";
import { formatList, roleColor } from "../fest/permissions/model";
import { RoleDot, RolePicker } from "../fest/permissions/RolePicker";
import type { OnboardingT } from "./strings";

/** "4 members", "Nobody has it", or null when the count is unknown. */
function countText(role: SetupRole, t: OnboardingT): string | null {
  if (role.count === null) return null;
  return role.count === 0 ? t("role.nobody") : t("role.members", { count: role.count });
}

export function RoleStep({
  roles,
  currentDjRoles,
  value,
  onChange,
}: {
  roles: SetupRole[];
  currentDjRoles: string[];
  value: string | null;
  onChange: (roleId: string | null) => void;
}) {
  const t = useTranslations("onboarding");
  const locale = useLocale();
  // RolePicker speaks GuildRole; the list is already highest first.
  const pickable: GuildRole[] = roles.map((r, i) => ({ id: r.id, name: r.name, color: r.color, position: roles.length - i, managed: false }));
  const byId = new Map(roles.map((r) => [r.id, r]));
  const chosen = value ? byId.get(value) : undefined;
  const isDj = (id: string) => currentDjRoles.includes(id);

  const note = (role: GuildRole): string | null => {
    const r = byId.get(role.id);
    return [isDj(role.id) ? t("role.alreadyDj") : null, r ? countText(r, t) : null].filter(Boolean).join(" · ") || null;
  };

  // A role picked with nobody in it (or an unknown count) is said right here too, not only on the summary.
  const caution = chosen ? (chosen.count === 0 ? t("warnings.empty_role.text") : chosen.count === null ? t("warnings.role_count_unknown.text") : null) : null;

  const kept = currentDjRoles
    .filter((id) => id !== value)
    .map((id) => byId.get(id)?.name)
    .filter((name): name is string => Boolean(name));

  return (
    <div className="space-y-4">
      <div className="rounded-[4px] border border-ink/25 bg-paper/70 p-4">
        <p className="text-[13px] font-semibold text-ink-3">{t("role.chosenLabel")}</p>
        {value ? (
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
            <RoleDot color={roleColor(chosen)} className="h-3 w-3" />
            <span className="text-[18px] font-semibold text-ink">{chosen ? `@${chosen.name}` : t("role.deleted")}</span>
            {chosen && countText(chosen, t) ? <span className="text-[14px] text-ink-2">· {countText(chosen, t)}</span> : null}
            {isDj(value) ? (
              <span className="rounded-[3px] border border-ink/25 px-1.5 py-0.5 text-[12px] font-semibold text-ink-2">{t("role.alreadyDj")}</span>
            ) : null}
          </p>
        ) : (
          <>
            <p className="mt-1 text-[18px] font-semibold text-ink">{t("role.none")}</p>
            {/* With DJ roles already there, the "these stay DJ roles" line below says who controls the music. */}
            {kept.length ? null : <p className="mt-0.5 text-[14px] leading-snug text-ink-2">{t("role.noneHint")}</p>}
          </>
        )}

        <div role="status" aria-live="polite">
          {caution ? (
            <p className="mt-3 flex gap-2 text-[14px] leading-snug text-ink">
              <TriangleAlert size={17} className="mt-px shrink-0" aria-hidden />
              {caution}
            </p>
          ) : null}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <RolePicker
            roles={pickable}
            exclude={value ? [value] : []}
            onPick={(id) => onChange(id)}
            label={value ? t("role.change") : t("role.pick")}
            unavailable={roles.length ? null : t("role.noRoles")}
            note={note}
          />
          {value ? (
            <button
              type="button"
              onClick={() => onChange(null)}
              className="inline-flex h-7 items-center rounded-[4px] px-2 text-[13px] font-semibold text-ink-2 underline underline-offset-2 transition-colors hover:bg-ink/[0.06] hover:text-ink"
            >
              {t("role.clear")}
            </button>
          ) : null}
        </div>
      </div>

      {kept.length ? <p className="text-[14px] leading-snug text-ink-2">{t("role.keeps", { names: formatList(locale, kept.map((name) => `@${name}`), "unit") })}</p> : null}
      {!roles.length ? <p className="text-[14px] leading-snug text-ink-2">{t("role.noRoles")}</p> : null}
    </div>
  );
}
