"use client";

/**
 * "Check a member": pick a role and read, for every action, whether it is
 * allowed and the rule that decided it. Uses the rules on screen (including
 * unsaved changes); "You" shows the server's own answer for the signed-in
 * member.
 */
import { useId, useMemo } from "react";
import { Check, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { GROUPS } from "@/lib/dash/types";
import type { Group, GuildRole, Me, PermissionConfig } from "@/lib/dash/types";
import { cx, Select } from "../ui";
import { evaluate, NOTE_ALONE } from "./evaluate";
import type { Note, Verdict } from "./evaluate";
import { formatList } from "./model";

export type CheckSubject = "me" | "everyone" | "admin" | `role:${string}`;

type DenialCode = "denied_user" | "denied_role" | "needs_admin" | "needs_dj";
const DENIAL_CODES: readonly string[] = ["denied_user", "denied_role", "needs_admin", "needs_dj"];

/**
 * Why the server refused "me" for a group. The API sends the English
 * `describeDenial` text from shared/permissions.ts; a `code` (its
 * PermissionReason) wins when the API sends one, otherwise the code is read
 * back from that text.
 */
function denialCode(v: { reason?: string }): DenialCode | null {
  const code = (v as { code?: unknown }).code;
  if (typeof code === "string" && DENIAL_CODES.includes(code)) return code as DenialCode;
  const r = v.reason ?? "";
  if (r.startsWith("You are on the deny list")) return "denied_user";
  if (r.startsWith("One of your roles is on the deny list")) return "denied_role";
  if (r.includes("is limited to server admins")) return "needs_admin";
  if (r.includes("is limited to DJs")) return "needs_dj";
  return null;
}

/** One answer: allowed or not, the deciding rule in words, and house rules that still help. */
interface Line {
  ok: boolean;
  rule: string;
  notes: Note[];
}

export function MemberCheck({
  config,
  roles,
  roleById,
  me,
  dirty,
  subject,
  onSubject,
}: {
  config: PermissionConfig;
  roles: GuildRole[];
  roleById: Map<string, GuildRole>;
  me: Me | null;
  dirty: boolean;
  subject: CheckSubject;
  onSubject: (s: CheckSubject) => void;
}) {
  const t = useTranslations("permissions");
  const locale = useLocale();
  const selectId = useId();
  const roleName = (id: string) => roleById.get(id)?.name ?? t("deletedRoleInline");

  const verdicts = useMemo(() => {
    const at = (id: string) => `@${roleName(id)}`;
    const ruleText = (v: Verdict): string => {
      switch (v.rule) {
        case "denyRole":
        case "allowRole":
        case "djRole":
          return t(`rules.${v.rule}`, { role: at(v.roles[0]) });
        case "djOnlyNotDj":
          return t("rules.djOnlyNotDj", { roles: formatList(locale, v.roles.map(at), "unit") });
        default:
          return t(`rules.${v.rule}`);
      }
    };
    const line = (v: Verdict): Line => ({ ok: v.ok, rule: ruleText(v), notes: v.notes });
    const out = {} as Record<Group, Line>;
    for (const g of GROUPS) {
      if (subject === "me" && me) {
        const v = me.groups[g];
        const code = v && !v.ok ? denialCode(v) : null;
        out[g] = {
          ok: v?.ok ?? false,
          rule: me.isAdmin
            ? t("rules.admin")
            : code
              ? t(`reasons.${code}`, { group: t(`groups.${g}.name`) })
              : v?.reason || (v?.ok ? t("rules.savedAllowed") : t("rules.savedBlocked")),
          notes: [],
        };
      } else if (subject === "admin") {
        out[g] = line(evaluate(config, g, { roles: [], isAdmin: true }));
      } else if (subject.startsWith("role:")) {
        out[g] = line(evaluate(config, g, { roles: [subject.slice(5)] }));
      } else {
        out[g] = line(evaluate(config, g, { roles: [] }));
      }
    }
    return out;
    // roleName is derived from roleById
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config, subject, me, roleById, t, locale]);

  const noteText = (n: Note): string =>
    n === "voteSkip" ? t("notes.voteSkip", { share: config.options.voteSkip.percentage / 100 }) : t(`notes.${n}`);

  const allowed = GROUPS.filter((g) => verdicts[g].ok).length;
  // "Alone with the bot" applies to every DJs row; say it once under the list.
  const alone = GROUPS.some((g) => verdicts[g].notes.includes(NOTE_ALONE));
  const listLabel =
    subject === "me" || subject === "admin"
      ? t("check.listLabel", { who: subject, name: "" })
      : t("check.listLabel", { who: "role", name: subject === "everyone" ? "@everyone" : `@${roleName(subject.slice(5))}` });

  return (
    <section aria-labelledby="perm-check" data-tour="permissions.check" className="mt-16 xl:mt-0">
      <h2 id="perm-check" className="bill text-[34px] sm:text-[40px]">
        {t("check.title")}
      </h2>
      <p className="mt-1.5 text-[14px] leading-snug text-ink-2">{t("check.intro")}</p>

      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-56">
          <label htmlFor={selectId} className="mb-1 block text-[12px] font-bold uppercase tracking-wide text-ink-3">
            {t("check.memberWith")}
          </label>
          <Select id={selectId} value={subject} onChange={(e) => onSubject(e.target.value as CheckSubject)}>
            {me ? <option value="me">{t("check.you", { name: me.username })}</option> : null}
            <option value="everyone">{t("check.noRoles")}</option>
            {roles.map((r) => (
              <option key={r.id} value={`role:${r.id}`}>
                @{r.name}
              </option>
            ))}
            <option value="admin">{t("check.manageServer")}</option>
          </Select>
        </div>
        <p className="pb-2 text-[14px] text-ink-2" aria-live="polite">
          {t.rich("check.allowedCount", {
            allowed,
            total: GROUPS.length,
            big: (chunks) => <span className="clock text-[22px] text-ink">{chunks}</span>,
            small: (chunks) => <span className="clock text-[15px] text-ink-3">{chunks}</span>,
          })}
        </p>
      </div>
      <p className="mt-2 text-[12.5px] text-ink-3">
        {subject === "me"
          ? dirty
            ? t("check.scopeMeDirty")
            : t("check.scopeMe")
          : dirty
            ? t("check.scopeDirty")
            : t("check.scopeSaved")}
      </p>

      <ul aria-label={listLabel} className="mt-3 border-t-2 border-ink">
        {GROUPS.map((g) => {
          const v = verdicts[g];
          const notes = v.notes.filter((n) => n !== NOTE_ALONE);
          return (
            <li key={g} className="flex gap-3 border-b border-rule py-2">
              <span
                aria-hidden
                className={cx(
                  "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-[3px]",
                  v.ok ? "bg-ink text-stock" : "dashed text-now",
                )}
              >
                {v.ok ? <Check size={13} strokeWidth={3} /> : <X size={13} strokeWidth={3} />}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-[14px] font-semibold leading-snug text-ink">{t(`groups.${g}.name`)}</span>
                  <span className={cx("shrink-0 text-[11.5px] font-bold uppercase tracking-wide", v.ok ? "text-ink" : "text-now")}>
                    {v.ok ? t("check.allowed") : t("check.blocked")}
                  </span>
                </div>
                <p className="text-[12.5px] leading-snug text-ink-3">{v.rule}</p>
                {notes.length ? (
                  <p className="text-[12.5px] leading-snug text-ink-2">
                    {t("notes.unless", { list: formatList(locale, notes.map(noteText), "disjunction") })}
                  </p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      {alone ? <p className="mt-2.5 text-[12.5px] leading-snug text-ink-2">{t("notes.aloneFootnote")}</p> : null}
    </section>
  );
}
