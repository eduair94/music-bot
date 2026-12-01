"use client";

/**
 * Permissions: who may do what, as festival wristbands. Edits collect in a
 * draft; a bottom strip saves or discards them. Members without the
 * Dashboard settings permission see the same screen read-only, with who
 * can change it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Lock } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { isDemo } from "@/lib/dash/demo";
import { useGuildMeta, useGuildSave, usePermissions } from "@/lib/dash/hooks";
import { useGuildLive } from "@/lib/dash/live";
import { GROUPS } from "@/lib/dash/types";
import type { Group, GroupRule, PermissionConfig, RuleMode } from "@/lib/dash/types";
import { useTour } from "../../onboarding/tours/useTour";
import { useToast } from "../Toast";
import { Button } from "../ui";
import { MemberCheck } from "./MemberCheck";
import type { CheckSubject } from "./MemberCheck";
import { configKey, describeChanges, formatList, normalize, pickableRoles, whoCanChange } from "./model";
import type { Change } from "./model";
import { SaveBar } from "./SaveBar";
import { DjRoles, HouseRules, SectionHead } from "./Sections";
import { StampMatrix } from "./StampMatrix";

type SaveResult = { ok?: boolean; config?: PermissionConfig } | PermissionConfig | null;

/** Thrown when the server answers `ok: false`; shown as the translated `saveRejected`. */
class RejectedError extends Error {}

export function PermissionsEditor() {
  const t = useTranslations("permissions");
  const locale = useLocale();
  const { guildId, fleet, me } = useGuildLive();
  const perms = usePermissions();
  const meta = useGuildMeta();
  const save = useGuildSave();
  const toast = useToast();

  // Demo only: ?view=member previews the read-only screen a non-admin gets.
  const [memberView, setMemberView] = useState(false);
  useEffect(() => {
    if (isDemo(guildId)) setMemberView(new URLSearchParams(window.location.search).get("view") === "member");
  }, [guildId]);

  const base = useMemo(() => (perms.data ? normalize(perms.data) : null), [perms.data]);
  const [draft, setDraft] = useState<PermissionConfig | null>(base);
  const lastBase = useRef<PermissionConfig | null>(base);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Adopt fresh server rules (another admin saved) unless mid-edit.
  useEffect(() => {
    if (!base) return;
    setDraft((d) => (!d || !lastBase.current || configKey(d) === configKey(lastBase.current) ? base : d));
    lastBase.current = base;
  }, [base]);

  // Ready once the rules have loaded; saving or another admin's edit never takes it back.
  useTour("permissions", { dataReady: draft !== null });

  const canEdit = Boolean(me?.groups.settings?.ok) && !memberView;
  const readOnly = !canEdit;
  const dirty = Boolean(base && draft && configKey(base) !== configKey(draft));
  const changeText = useCallback(
    (c: Change): string => {
      switch (c.kind) {
        case "mode":
          return t("changes.mode", { group: t(`groups.${c.group}.name`), mode: t(`modes.${c.mode}.name`) });
        case "exceptions":
          return t("changes.exceptions", { group: t(`groups.${c.group}.name`) });
        default:
          return t(`changes.${c.kind}`);
      }
    },
    [t],
  );
  const changes = useMemo(() => (base && draft && dirty ? describeChanges(base, draft).map(changeText) : []), [base, draft, dirty, changeText]);

  const roles = useMemo(() => pickableRoles(meta.data?.roles ?? [], guildId), [meta.data, guildId]);
  const roleById = useMemo(() => new Map((meta.data?.roles ?? []).map((r) => [r.id, r])), [meta.data]);
  const rolesUnavailable = meta.error ? t("rolesLoadError") : !meta.data ? t("rolesLoading") : null;

  // Members we can name: whoever requested something on the bill, and you.
  const known = useMemo(() => {
    const m = new Map<string, string>();
    if (me) m.set(me.userId, me.username);
    for (const i of fleet?.instances ?? []) {
      const p = i.playback;
      for (const t of [p?.currentTrack, ...(p?.queue ?? [])]) if (t?.requestedBy) m.set(t.requestedBy.id, t.requestedBy.username);
    }
    return [...m.entries()].map(([id, username]) => ({ id, username }));
  }, [fleet, me]);

  const [subject, setSubject] = useState<CheckSubject>("everyone");
  const subjectTouched = useRef(false);
  useEffect(() => {
    if (!subjectTouched.current && me && readOnly) setSubject("me");
  }, [me, readOnly]);

  const edit = useCallback((fn: (c: PermissionConfig) => PermissionConfig) => {
    setSaveError(null);
    setDraft((d) => (d ? fn(d) : d));
  }, []);
  const onMode = useCallback(
    (g: Group, mode: RuleMode) => edit((c) => ({ ...c, groups: { ...c.groups, [g]: { ...c.groups[g], mode } } })),
    [edit],
  );
  const onRule = useCallback(
    (g: Group, patch: Partial<GroupRule>) => edit((c) => ({ ...c, groups: { ...c.groups, [g]: { ...c.groups[g], ...patch } } })),
    [edit],
  );

  const discard = useCallback(() => {
    if (!base) return;
    setDraft(base);
    setSaveError(null);
  }, [base]);

  const commit = useCallback(async () => {
    if (!draft || !base || saving || readOnly) return;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await save<SaveResult>("permissions", "PUT", draft);
      if (res && "ok" in res && res.ok === false) throw new RejectedError();
      const fromServer = res && "config" in res && res.config ? res.config : res && "groups" in res ? res : draft;
      const next = normalize(fromServer as PermissionConfig);
      const what = describeChanges(base, next).map(changeText);
      lastBase.current = next;
      perms.setData(next);
      setDraft(next);
      toast.push({
        title: t("saved"),
        detail: what.length ? `${what.slice(0, 3).join(" · ")}${what.length > 3 ? ` · ${t("more", { count: what.length - 3 })}` : ""}` : undefined,
      });
    } catch (e) {
      setSaveError(e instanceof RejectedError ? t("saveRejected") : e instanceof Error ? e.message : t("saveFailed"));
    } finally {
      setSaving(false);
    }
  }, [draft, base, saving, readOnly, save, perms, toast, t, changeText]);

  // Ctrl/Cmd+S saves; leaving with unsaved changes asks first.
  useEffect(() => {
    if (!dirty) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void commit();
      }
    };
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [dirty, commit]);

  const roleName = (id: string) => roleById.get(id)?.name ?? t("deletedRoleInline");
  const whoText = (c: PermissionConfig): string => {
    const { mode, roleIds } = whoCanChange(c);
    if (mode === "everyone") return t("whoCanChange.anyone");
    const roles = formatList(locale, roleIds.map((id) => `@${roleName(id)}`));
    if (mode === "dj") return roleIds.length ? t("whoCanChange.djsAnd", { roles }) : t("whoCanChange.djs");
    return roleIds.length ? t("whoCanChange.adminsAnd", { roles }) : t("whoCanChange.admins");
  };
  const counts = draft
    ? GROUPS.reduce((acc, g) => ({ ...acc, [draft.groups[g].mode]: (acc[draft.groups[g].mode] ?? 0) + 1 }), {} as Partial<Record<RuleMode, number>>)
    : {};

  return (
    <div className="px-4 pb-32 sm:px-6">
      {/* Title row */}
      <div className="flex flex-wrap items-end gap-x-5 gap-y-2 pb-3 pt-4">
        <h1 className="bill text-[52px] leading-[0.85] sm:text-[60px]">{t("title")}</h1>
        {draft ? (
          readOnly ? (
            <p className="flex items-center gap-1.5 pb-1 text-[15px] text-ink-2">
              <Lock size={15} className="shrink-0" aria-hidden />
              {me ? t("readOnly", { who: whoText(base ?? draft) }) : t("checkingAccess")}
            </p>
          ) : (
            <p className="pb-1 text-[15px] text-ink-2">
              {fleet?.guild.name ? `${fleet.guild.name} · ` : ""}
              {t("counts", { everyone: counts.everyone ?? 0, dj: counts.dj ?? 0, admins: counts.admins ?? 0 })}
            </p>
          )
        ) : null}
      </div>

      {!draft ? (
        perms.error ? (
          <div className="mt-6 max-w-xl border-t-2 border-ink pt-5">
            <p className="text-[15px] text-ink-2">{t("loadError", { error: perms.error })}</p>
            <Button variant="ink" className="mt-4" onClick={() => void perms.reload()}>
              {t("tryAgain")}
            </Button>
          </div>
        ) : (
          <div aria-busy="true" aria-label={t("loading")} className="mt-4 grid gap-10 xl:grid-cols-12">
            <div className="space-y-2 xl:col-span-8">
              <div className="h-28 animate-pulse rounded-[4px] bg-ink/[0.07]" />
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className="h-16 animate-pulse rounded-[4px] bg-ink/[0.05]" style={{ animationDelay: `${i * 90}ms` }} />
              ))}
            </div>
            <div className="hidden h-96 animate-pulse rounded-[4px] bg-ink/[0.05] xl:col-span-4 xl:block" />
          </div>
        )
      ) : (
        <div className="grid gap-x-12 xl:grid-cols-12">
          <div className="min-w-0 xl:col-span-8">
            <section aria-labelledby="perm-who" className="mt-6">
              <SectionHead id="perm-who" title={t("who.title")}>
                {readOnly ? t("who.introRead") : t("who.introEdit")}
              </SectionHead>
              <StampMatrix
                config={draft}
                readOnly={readOnly}
                roles={roles}
                roleById={roleById}
                rolesUnavailable={rolesUnavailable}
                known={known}
                onMode={onMode}
                onRule={onRule}
              />
            </section>

            <DjRoles
              config={draft}
              readOnly={readOnly}
              roles={roles}
              roleById={roleById}
              rolesUnavailable={rolesUnavailable}
              onChange={(djRoles) => edit((c) => ({ ...c, djRoles }))}
            />

            <HouseRules config={draft} readOnly={readOnly} onChange={(options) => edit((c) => ({ ...c, options }))} />

            {/* Which channels each bot may serve sits with its home channel in Settings. */}
            <p className="mt-16 flex flex-wrap items-baseline gap-x-3 gap-y-1 border-y border-rule py-3.5 text-[14px] text-ink-2">
              <span>{t("stagesNote")}</span>
              <Link
                href={`/servers/${guildId}/settings#stages`}
                className="inline-flex items-center gap-1 font-semibold text-ink underline underline-offset-2 hover:no-underline"
              >
                {t("stagesLink")} <ArrowRight size={14} aria-hidden className="self-center" />
              </Link>
            </p>
          </div>

          <aside className="min-w-0 xl:col-span-4">
            <div className="xl:sticky xl:top-[calc(4rem+26px)] xl:mt-6 xl:max-h-[calc(100dvh-4rem-40px)] xl:overflow-y-auto xl:pb-4">
              <MemberCheck
                config={draft}
                roles={roles}
                roleById={roleById}
                me={me}
                dirty={dirty}
                subject={subject}
                onSubject={(s) => {
                  subjectTouched.current = true;
                  setSubject(s);
                }}
              />
            </div>
          </aside>
        </div>
      )}

      <SaveBar dirty={dirty && !readOnly} saving={saving} error={saveError} changes={changes} onDiscard={discard} onSave={() => void commit()} />
    </div>
  );
}
