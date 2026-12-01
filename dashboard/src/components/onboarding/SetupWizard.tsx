"use client";

/**
 * Quick setup, web half (`/servers/[guildId]/setup`): one decision per
 * screen with the recommended choice preselected, a plain-language summary
 * with the before → after diff, and nothing saved until Apply. Apply and Undo
 * are one request each (POST /setup, POST /setup/undo); in demo mode they are
 * answered locally and write nothing.
 *
 * Spec: docs/superpowers/specs/2026-11-29-onboarding-quick-setup-design.md §3–4.
 */
import { useCallback, useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { track } from "@/lib/analytics/track";
import { ApiError, guildApi } from "@/lib/dash/api";
import { demoApplySetup, isDemo } from "@/lib/dash/demo";
import { useSetupState } from "@/lib/dash/hooks";
import { useGuildLive } from "@/lib/dash/live";
import type { SetupState } from "@/lib/quick-setup";
import type { PresetId, QuickSetupInput } from "../../../../shared/quickSetup";
import { formatList } from "../fest/permissions/model";
import { Button, cx } from "../fest/ui";
import { ChannelStep } from "./ChannelStep";
import { LanguageStep } from "./LanguageStep";
import { PresetStep } from "./PresetStep";
import { RoleStep } from "./RoleStep";
import { SetupDone, UNDO_TRIGGER_ID, UndoneNotice, UndoOffer, type UndoPhase } from "./SetupDone";
import { SetupSummary } from "./SetupSummary";
import { channelLabel, languageName, type OnboardingT, type ValueNames } from "./strings";
import {
  initWizard,
  progressOf,
  setupInput,
  stepsFor,
  usesDjRole,
  wizardReducer,
  type WalkStep,
  type WizardContext,
  type WizardStep,
} from "./wizardState";

type Doc = Record<string, unknown>;

interface ApplyResponse {
  ok: boolean;
  noop: boolean;
  settings: Doc;
}

/** `message` null: no reason from the server (shown as `summary.generic`). */
type ApplyError = { kind: "forbidden" } | { kind: "failed"; message: string | null };

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function sendApply(guildId: string, input: QuickSetupInput): Promise<ApplyResponse> {
  if (isDemo(guildId)) {
    await pause(450);
    return demoApplySetup(input);
  }
  return guildApi<ApplyResponse>(guildId, "setup", { method: "POST", body: JSON.stringify(input) });
}

async function sendUndo(guildId: string): Promise<void> {
  if (isDemo(guildId)) {
    await pause(350);
    return;
  }
  await guildApi<{ ok: true }>(guildId, "setup/undo", { method: "POST" });
}

/** A 400 carries the server's own plain reason; a 403 means the member may not apply. */
function applyErrorOf(e: unknown): ApplyError {
  if (e instanceof ApiError && e.status === 403) return { kind: "forbidden" };
  if (e instanceof ApiError && e.status === 400) {
    const reason = (e.body as { error?: unknown } | undefined)?.error;
    return { kind: "failed", message: typeof reason === "string" && reason ? reason : e.message };
  }
  return { kind: "failed", message: null };
}

function undoErrorOf(e: unknown, t: OnboardingT): string {
  if (e instanceof ApiError && e.status === 403) return `${t("readOnly.title")}. ${t("readOnly.body")}`;
  const reason = e instanceof ApiError ? (e.body as { reason?: unknown } | undefined)?.reason : undefined;
  return reason === "none" || reason === "expired" ? t(`undo.refused.${reason}`) : t("undo.failed");
}

/** Where the wizard starts: the recommendation, the current language, and a DJ role that still exists. */
function contextOf(data: SetupState): WizardContext {
  return {
    recommendedPreset: data.recommendedPreset,
    currentLanguage: data.current.language,
    currentDjRoleId: data.current.djRoles.find((id) => data.roles.some((r) => r.id === id)) ?? null,
  };
}

const undoOpen = (data: SetupState): boolean => Boolean(data.quickSetup?.undoUntil && Date.parse(data.quickSetup.undoUntil) > Date.now());

export function SetupWizard() {
  const t = useTranslations("onboarding");
  const { fleet, guildId } = useGuildLive();
  const setup = useSetupState();
  const guildName = fleet?.guild.name ?? guildId;

  return (
    <div className="pb-24">
      <div className="flex flex-wrap items-end gap-x-5 gap-y-2 px-4 pb-3 pt-4 sm:px-6">
        <h1 className="bill text-[52px] leading-[0.85] sm:text-[60px]">{t("page.title")}</h1>
        <p className="pb-1 text-[15px] text-ink-2">{t("page.intro", { guild: guildName })}</p>
      </div>
      <div className="border-t-2 border-ink px-4 sm:px-6">
        {setup.error && !setup.data ? (
          <LoadError message={setup.error} onRetry={() => void setup.reload()} />
        ) : !setup.data ? (
          <Skeleton />
        ) : !setup.data.canApply ? (
          <ReadOnly guildId={guildId} />
        ) : (
          <Wizard data={setup.data} reload={setup.reload} guildId={guildId} guildName={guildName} />
        )}
      </div>
    </div>
  );
}

function Wizard({
  data,
  reload,
  guildId,
  guildName,
}: {
  data: SetupState;
  /** Refetch GET /setup; resolves to the fresh state, or null when it could not load. */
  reload: () => Promise<SetupState | null>;
  guildId: string;
  guildName: string;
}) {
  const t = useTranslations("onboarding");
  const locale = useLocale();
  const [state, dispatch] = useReducer(wizardReducer, contextOf(data), initWizard);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<ApplyError | null>(null);
  const [last, setLast] = useState<{ input: QuickSetupInput; noop: boolean; settings: Doc } | null>(null);
  const [undo, setUndo] = useState<UndoPhase>({ phase: "idle" });
  const [refreshing, setRefreshing] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const busy = useRef(false);

  // One setup_start per visit by someone who can apply.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    track("setup_start", { preset: data.recommendedPreset, surface: "web" });
  }, [data.recommendedPreset]);

  // A new screen: move focus to its heading so screen readers announce it (not on first load).
  const shownStep = useRef(state.step);
  useEffect(() => {
    if (shownStep.current === state.step) return;
    shownStep.current = state.step;
    heading.current?.focus();
  }, [state.step]);

  // The undo confirmation just closed: keep focus on the page, not on a button that is gone.
  const undoWas = useRef(undo.phase);
  useEffect(() => {
    if (undo.phase === "done") heading.current?.focus();
    else if (undo.phase === "idle" && undoWas.current === "confirm") document.getElementById(UNDO_TRIGGER_ID)?.focus();
    undoWas.current = undo.phase;
  }, [undo.phase]);

  const roleName = useCallback((id: string) => data.roles.find((r) => r.id === id)?.name ?? t("role.deleted"), [data.roles, t]);
  const names: ValueNames = {
    channel: (id) => {
      const channel = data.textChannels.find((c) => c.id === id);
      return channel ? channelLabel(channel.name) : null;
    },
    language: (code) => languageName(code, t),
    list: (items) => formatList(locale, items, "unit"),
  };

  const input = setupInput(state);

  const apply = async () => {
    if (busy.current) return;
    busy.current = true;
    setApplying(true);
    setApplyError(null);
    try {
      const res = await sendApply(guildId, input);
      setLast({ input, noop: res.noop, settings: res.settings });
      setUndo({ phase: "idle" });
      track("setup_apply", { preset: input.preset, surface: "web" });
      dispatch({ type: "applied" });
      void reload();
    } catch (e) {
      setApplyError(applyErrorOf(e));
    } finally {
      busy.current = false;
      setApplying(false);
    }
  };

  /**
   * After an undo the server's values changed under the walk: start it again
   * from freshly loaded state, so the recommendation, the current language and
   * the DJ role are preselected from what is there now, not from the undone
   * setup. Until that state arrives nothing can be chosen.
   */
  const restartFresh = async () => {
    const fresh = await reload();
    if (fresh) {
      dispatch({ type: "restart", ctx: contextOf(fresh) });
      setUndo({ phase: "done" });
    } else {
      setUndo({ phase: "done", stale: true });
    }
  };

  const runUndo = async (preset: PresetId) => {
    setUndo({ phase: "busy" });
    try {
      await sendUndo(guildId);
    } catch (e) {
      setUndo({ phase: "confirm", error: undoErrorOf(e, t) });
      return;
    }
    track("setup_undo", { preset, surface: "web" });
    setLast(null);
    setApplyError(null);
    // The undo button stays busy until the fresh state is in.
    await restartFresh();
  };

  const retryRefresh = async () => {
    setRefreshing(true);
    try {
      await restartFresh();
    } finally {
      setRefreshing(false);
    }
  };

  const step = state.step;
  const editing = state.returnTo === "summary";
  const { index, total } = progressOf(state);
  const walk = stepsFor(state.choice.preset);

  const titles: Record<WizardStep, { title: string; hint?: string }> = {
    preset: { title: t("preset.heading"), hint: t("preset.hint") },
    role: { title: t("role.heading"), hint: t("role.hint") },
    language: { title: t("language.heading"), hint: t("language.hint") },
    channel: { title: t("channel.heading"), hint: t("channel.hint") },
    summary: { title: t("summary.heading"), hint: t("summary.hint") },
    done: { title: t("done.heading") },
  };

  // Done screen facts. Never claim the role became a DJ role unless the saved rules say so.
  const savedDjRoles = (last?.settings.permissionConfig as { djRoles?: unknown } | null | undefined)?.djRoles;
  const djRoleAdded = Boolean(last?.input.djRoleId && Array.isArray(savedDjRoles) && savedDjRoles.includes(last.input.djRoleId));
  // A fresh apply can be undone; a no-op only when the earlier setup still can.
  const doneCanUndo = last ? !last.noop || undoOpen(data) : false;
  const undonePreset: PresetId = last && !last.noop ? last.input.preset : (data.quickSetup?.preset ?? state.choice.preset);

  // Undone, but the fresh state didn't load: only the notice and a retry, never a walk on stale values.
  const stale = undo.phase === "done" && undo.stale === true;
  const shown = stale ? { title: t("undo.undoneHeading"), hint: undefined } : titles[step];

  let body: ReactNode = null;
  if (stale) {
    body = (
      <UndoneNotice
        text={t("undo.undoneStale")}
        actionLabel={t("loadError.retry")}
        busy={refreshing}
        onAction={() => void retryRefresh()}
      />
    );
  } else if (step === "preset") {
    const offer =
      undo.phase === "done" ? (
        <UndoneNotice />
      ) : data.quickSetup && undoOpen(data) ? (
        <UndoOffer
          preset={data.quickSetup.preset}
          appliedAt={data.quickSetup.appliedAt}
          undoUntil={data.quickSetup.undoUntil!}
          editedSince={data.quickSetup.editedSince}
          undo={undo}
          onAsk={() => setUndo({ phase: "confirm" })}
          onConfirm={() => void runUndo(data.quickSetup!.preset)}
          onCancel={() => setUndo({ phase: "idle" })}
        />
      ) : null;
    body = (
      <PresetStep
        value={state.choice.preset}
        recommended={data.recommendedPreset}
        onChange={(preset) => dispatch({ type: "setPreset", preset })}
        onUseRecommended={() => dispatch({ type: "useRecommended" })}
        undoSlot={offer}
      />
    );
  } else if (step === "role") {
    body = (
      <RoleStep
        roles={data.roles}
        currentDjRoles={data.current.djRoles}
        value={state.choice.djRoleId}
        onChange={(roleId) => dispatch({ type: "setRole", roleId })}
      />
    );
  } else if (step === "language") {
    body = (
      <LanguageStep
        value={state.choice.language}
        current={data.current.language}
        onChange={(language) => dispatch({ type: "setLanguage", language })}
      />
    );
  } else if (step === "channel") {
    body = (
      <ChannelStep
        value={state.choice.textChannel}
        channels={data.textChannels}
        currentAllowed={data.current.allowedTextChannels}
        names={names}
        onChange={(textChannel) => dispatch({ type: "setTextChannel", textChannel })}
      />
    );
  } else if (step === "summary") {
    body = (
      <SetupSummary
        input={input}
        data={data}
        base={data.base ?? null}
        names={names}
        onPickRole={() => dispatch({ type: "edit", step: "role" })}
        onUseFriends={() => {
          dispatch({ type: "useFriends" });
          heading.current?.focus();
        }}
      />
    );
  } else if (last) {
    body = (
      <SetupDone
        guildId={guildId}
        guildName={guildName}
        input={last.input}
        noop={last.noop}
        djRoleAdded={djRoleAdded}
        roleName={roleName}
        canUndo={doneCanUndo}
        editedSince={last.noop ? Boolean(data.quickSetup?.editedSince) : false}
        appliedAt={last.noop ? (data.quickSetup?.appliedAt ?? null) : null}
        undo={undo}
        onAskUndo={() => setUndo({ phase: "confirm" })}
        onConfirmUndo={() => void runUndo(undonePreset)}
        onCancelUndo={() => setUndo({ phase: "idle" })}
      />
    );
  }

  return (
    <div className="grid gap-8 py-6 lg:grid-cols-[minmax(0,46rem)_18rem] lg:gap-10">
      <div className="min-w-0">
        {step !== "done" && !stale ? <Progress steps={walk} index={index} total={total} /> : null}

        <section aria-labelledby="setup-step-title" className={step !== "done" && !stale ? "mt-6" : undefined}>
          <h2 id="setup-step-title" ref={heading} tabIndex={-1} className="bill text-[34px] sm:text-[40px]" style={{ outline: "none" }}>
            {shown.title}
          </h2>
          {shown.hint ? <p className="mt-2 max-w-prose text-[15px] leading-snug text-ink-2">{shown.hint}</p> : null}
          <div className="mt-5">{body}</div>
        </section>

        {step !== "done" && !stale ? (
          <div className="mt-8 border-t border-rule pt-4">
            {step === "summary" && applyError ? <ApplyErrorBox error={applyError} onRetry={() => void apply()} /> : null}
            <div className="flex flex-wrap items-center gap-2">
              {editing ? (
                <Button variant="ink" onClick={() => dispatch({ type: "next" })}>
                  {t("nav.backToSummary")}
                </Button>
              ) : (
                <>
                  {step !== "preset" ? (
                    <Button variant="outline" onClick={() => dispatch({ type: "back" })} disabled={applying}>
                      {t("nav.back")}
                    </Button>
                  ) : null}
                  {step === "summary" ? (
                    <>
                      <Button variant="ink" size="lg" className="ml-auto" busy={applying} onClick={() => void apply()}>
                        {t("summary.apply")}
                      </Button>
                      <p className="w-full text-right text-[13px] text-ink-3">{t("summary.undoNote")}</p>
                    </>
                  ) : (
                    <Button variant="ink" className="ml-auto" onClick={() => dispatch({ type: "next" })}>
                      {step === "channel" ? t("nav.review") : t("nav.next")}
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>
        ) : null}
      </div>

      {step !== "done" && !stale ? <Recap input={input} roleName={roleName} names={names} /> : null}
    </div>
  );
}

function Progress({ steps, index, total }: { steps: WalkStep[]; index: number; total: number }) {
  const t = useTranslations("onboarding");
  return (
    <nav aria-label={t("progress.label")}>
      <ol className="flex gap-1.5">
        {steps.map((s, i) => (
          <li key={s} className="min-w-0 flex-1" aria-current={i === index ? "step" : undefined}>
            <span aria-hidden className={cx("block h-1.5 rounded-[2px] transition-colors duration-200 motion-reduce:transition-none", i <= index ? "bg-ink" : "bg-ink/15")} />
            <span className={cx("sr-only mt-1.5 truncate text-[12.5px] font-semibold sm:not-sr-only sm:block", i === index ? "text-ink" : "text-ink-3")}>
              {t(`steps.${s}`)}
              {i < index ? <span className="sr-only"> ({t("progress.done")})</span> : null}
            </span>
          </li>
        ))}
      </ol>
      <p aria-hidden className="mt-2 text-[13px] font-semibold text-ink-2 sm:hidden">
        {t("progress.step", { n: index + 1, total, name: t(`steps.${steps[index]}`) })}
      </p>
    </nav>
  );
}

/** Wide screens: the choices so far, beside the step. */
function Recap({ input, roleName, names }: { input: QuickSetupInput; roleName: (id: string) => string; names: ValueNames }) {
  const t = useTranslations("onboarding");
  const channel =
    input.textChannel === "keep"
      ? t("channel.keep")
      : input.textChannel === "any"
        ? t("channel.any")
        : (names.channel(input.textChannel) ?? t("channel.one"));
  const rows: [string, string][] = [
    [t("recap.preset"), t(`presets.${input.preset}.name`)],
    ...(usesDjRole(input.preset) ? [[t("recap.role"), input.djRoleId ? `@${roleName(input.djRoleId)}` : t("role.none")] as [string, string]] : []),
    [t("recap.language"), names.language(input.language)],
    [t("recap.channel"), channel],
  ];
  return (
    <aside aria-label={t("recap.title")} className="hidden lg:block">
      <div className="sticky top-[5.5rem] rounded-[4px] border border-ink/25 bg-paper/60 p-4">
        <p className="bill text-xl">{t("recap.title")}</p>
        <dl className="mt-3 divide-y divide-rule-soft">
          {rows.map(([label, value]) => (
            <div key={label} className="py-2">
              <dt className="text-[12.5px] text-ink-3">{label}</dt>
              <dd className="text-[14px] font-semibold text-ink">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-[13px] leading-snug text-ink-3">{t("recap.nothingSaved")}</p>
      </div>
    </aside>
  );
}

function ApplyErrorBox({ error, onRetry }: { error: ApplyError; onRetry: () => void }) {
  const t = useTranslations("onboarding");
  return (
    <div role="alert" className="mb-4 rounded-[4px] border border-now bg-paper p-3.5">
      {error.kind === "forbidden" ? (
        <>
          <p className="text-[15px] font-semibold text-ink">{t("readOnly.title")}</p>
          <p className="mt-0.5 text-[14px] leading-snug text-ink-2">{t("readOnly.body")}</p>
        </>
      ) : (
        <>
          <p className="text-[15px] font-semibold text-ink">{t("summary.failed")}</p>
          <p className="mt-0.5 text-[14px] leading-snug text-ink-2">{error.message ?? t("summary.generic")}</p>
          <Button size="sm" variant="outline" className="mt-2.5" onClick={onRetry}>
            {t("summary.retry")}
          </Button>
        </>
      )}
    </div>
  );
}

function ReadOnly({ guildId }: { guildId: string }) {
  const t = useTranslations("onboarding");
  return (
    <div className="mt-6 flex max-w-2xl items-start gap-4 rounded-[4px] border border-ink bg-paper px-4 py-4">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/dash/band-red.webp" alt="" width={64} height={64} className="hidden h-16 w-16 shrink-0 sm:block" />
      <div className="min-w-0">
        <h2 className="text-[17px] font-semibold text-ink">{t("readOnly.title")}</h2>
        <p className="mt-1 text-[14px] leading-snug text-ink-2">{t("readOnly.body")}</p>
        <p className="mt-2 text-[14px] leading-snug text-ink-2">{t("readOnly.play")}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Link
            href={`/servers/${guildId}/player`}
            className="inline-flex h-10 items-center rounded-[4px] bg-ink px-4 text-sm font-semibold text-stock transition-colors hover:bg-ink-2"
          >
            {t("readOnly.player")}
          </Link>
          <Link
            href={`/servers/${guildId}/permissions`}
            className="inline-flex h-10 items-center rounded-[4px] border border-ink px-4 text-sm font-semibold text-ink transition-colors hover:bg-ink hover:text-stock"
          >
            {t("readOnly.permissions")}
          </Link>
        </div>
      </div>
    </div>
  );
}

function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const t = useTranslations("onboarding");
  return (
    <div className="py-12">
      <p className="bill text-[34px]">{t("loadError.title")}</p>
      <p className="mt-2 max-w-prose text-[15px] text-ink-2">{t("loadError.body", { reason: message })}</p>
      <Button variant="ink" className="mt-4" onClick={onRetry}>
        {t("loadError.retry")}
      </Button>
    </div>
  );
}

function Skeleton() {
  const t = useTranslations("onboarding");
  return (
    <div aria-busy="true" aria-label={t("loading")} className="max-w-3xl py-6">
      <div className="flex gap-1.5">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="h-1.5 flex-1 rounded-[2px] bg-ink/10" />
        ))}
      </div>
      <div className="mt-8 h-10 w-80 max-w-full rounded-[4px] bg-ink/10 motion-safe:animate-pulse" />
      <div className="mt-6 space-y-2.5">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-20 rounded-[4px] bg-ink/[0.06] motion-safe:animate-pulse" style={{ animationDelay: `${i * 90}ms` }} />
        ))}
      </div>
    </div>
  );
}
