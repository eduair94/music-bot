"use client";

/**
 * Getting started, on top of a server's Fleet page: Bypass added, quick
 * setup, a first song, the page tour and (optionally) more Bypass bots, each
 * undone step with the one button that does it. Members who can't change
 * settings get a one-line /play hint instead. Either can be hidden per server
 * and browser (checklist.ts), and the card hides itself once every step that
 * counts is done. Like the tours, the card and the Settings banner never show
 * in a browser that can't remember a dismissal (storage blocked).
 *
 * Also here: the slim "not set up yet" banner at the top of Settings.
 * "Set up" always comes from GET /setup (computed on the server).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Check, Copy, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { track } from "@/lib/analytics/track";
import { useSetupState } from "@/lib/dash/hooks";
import { useGuildLive } from "@/lib/dash/live";
import type { SetupState } from "@/lib/quick-setup";
import type { StageInviteFlow } from "../fest/StageInvites";
import { Button, cx } from "../fest/ui";
import {
  anyStagePlaying,
  checklistComplete,
  checklistSteps,
  fleetTourEnded,
  hideChecklist,
  promptState,
  type ChecklistStep,
  type ChecklistStepId,
  type PromptState,
} from "./checklist";
import { useTourContext } from "./tours/TourProvider";
import { browserStorage, readTours, TOUR_DONE_EVENT } from "./tours/tourState";

/** After this long the Fleet tour may start even if GET /setup hasn't answered (the card may then appear later). */
const SETTLE_TIMEOUT_MS = 4000;
/** Coming back to the tab (from Discord, after a first /play) reads GET /setup again, at most this often. */
const RETURN_REFRESH_MS = 60_000;

const linkInk =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-[4px] bg-ink px-3 text-[13px] font-semibold text-stock transition-colors duration-150 hover:bg-ink-2";
const linkOutline =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-[4px] border border-ink bg-paper/60 px-3 text-[13px] font-semibold text-ink transition-colors duration-150 hover:bg-ink hover:text-stock";

/** What this browser lets the prompt do for the server (promptState): null until read, so nothing renders before. */
function usePrompt(guildId: string, surface: "checklist" | "settings") {
  const [state, setState] = useState<PromptState | null>(null);
  useEffect(() => setState(promptState(guildId, browserStorage(), surface)), [guildId, surface]);
  const hide = useCallback(() => {
    hideChecklist(guildId, browserStorage(), surface);
    setState("hidden");
  }, [guildId, surface]);
  return [state, hide] as const;
}

function HideButton({ label, onHide }: { label: string; onHide: () => void }) {
  return (
    <button
      type="button"
      onClick={onHide}
      aria-label={label}
      title={label}
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] text-ink-2 transition-colors hover:bg-ink/[0.06] hover:text-ink"
    >
      <X size={16} aria-hidden />
    </button>
  );
}

// ── Fleet page ──────────────────────────────────────────────────────────────

/**
 * The checklist slot above the bill. `onSettled` fires once the card has
 * decided what to show (or after a few seconds), so the Fleet tour never
 * starts while the bill is still moving down under it.
 */
export function Checklist({ invites, onSettled }: { invites: StageInviteFlow; onSettled: () => void }) {
  const { guildId, me } = useGuildLive();
  const [prompt, hide] = usePrompt(guildId, "checklist");
  const member = me !== null && !me.groups?.settings?.ok;

  const hideAndTrack = useCallback(() => {
    hide();
    track("checklist_action", { step: "hide" });
  }, [hide]);

  // Nothing (more) will render above the bill: hidden, no storage, or the members' one-line hint.
  useEffect(() => {
    if (prompt === "hidden" || prompt === "unavailable" || (prompt === "shown" && member)) onSettled();
  }, [prompt, member, onSettled]);
  useEffect(() => {
    const t = setTimeout(onSettled, SETTLE_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [onSettled]);

  if (prompt === null || prompt === "hidden" || me === null) return null;
  // Only the settings group may run quick setup: everyone else gets the one-line hint, without asking GET /setup.
  // Without storage the hint has no dismiss button (it couldn't stay dismissed) and the card doesn't show at all.
  if (member) return <MemberHint onHide={prompt === "shown" ? hideAndTrack : undefined} />;
  if (prompt !== "shown") return null;
  return <ChecklistCard invites={invites} onHide={hideAndTrack} onSettled={onSettled} />;
}

function MemberHint({ onHide }: { onHide?: () => void }) {
  const t = useTranslations("onboarding");
  return (
    <div
      className={cx(
        "mx-4 mb-3 flex items-center gap-3 rounded-[4px] border-[1.5px] border-dashed border-ink/40 pl-3.5 sm:mx-6",
        onHide ? "py-1 pr-1" : "py-2 pr-3.5",
      )}
    >
      <p className="min-w-0 flex-1 text-[14px] font-semibold text-ink">{t("checklist.memberHint")}</p>
      {onHide ? <HideButton label={t("checklist.memberHintHide")} onHide={onHide} /> : null}
    </div>
  );
}

/** Read GET /setup again when the member comes back to the tab, at most once a minute. */
function useRefreshOnReturn(reload: () => Promise<unknown>) {
  const last = useRef(Date.now());
  useEffect(() => {
    const onBack = () => {
      if (document.visibilityState !== "visible" || Date.now() - last.current < RETURN_REFRESH_MS) return;
      last.current = Date.now();
      void reload();
    };
    document.addEventListener("visibilitychange", onBack);
    return () => document.removeEventListener("visibilitychange", onBack);
  }, [reload]);
}

function ChecklistCard({ invites, onHide, onSettled }: { invites: StageInviteFlow; onHide: () => void; onSettled: () => void }) {
  const t = useTranslations("onboarding");
  const { guildId, me, fleet } = useGuildLive();
  const setup = useSetupState();
  const { start: startTour } = useTourContext();
  const [tourDone, setTourDone] = useState(false);

  // The tour's own memory, read now and again whenever a tour ends (it may have started on its own). The event
  // itself ticks the step, so it ticks within the visit even if storage can't be read back.
  useEffect(() => {
    const read = () => readTours()?.fleet === "done";
    setTourDone(read());
    const onEnd = (e: Event) => setTourDone((done) => done || fleetTourEnded((e as CustomEvent).detail) || read());
    window.addEventListener(TOUR_DONE_EVENT, onEnd);
    return () => window.removeEventListener(TOUR_DONE_EVENT, onEnd);
  }, []);
  useRefreshOnReturn(setup.reload);

  const data = setup.data;
  const settled = data !== null || setup.error !== null;
  useEffect(() => {
    if (settled) onSettled();
  }, [settled, onSettled]);

  // Loading or failed: no card at all (never a skeleton above the bill).
  if (!data) return null;
  const played = data.base?.totalSongsPlayed;
  const steps = checklistSteps({
    setUp: data.setUp,
    songsPlayed: typeof played === "number" ? played : 0,
    playingNow: anyStagePlaying(fleet?.instances),
    tourDone,
    // The guided "add the missing stages" run, as offered to managers above the bill.
    hasFleetInvites: Boolean(me?.isAdmin) && invites.invitable.length > 0,
    canApply: data.canApply,
  });
  if (!steps.length) return <MemberHint onHide={onHide} />;
  if (checklistComplete(steps)) return null;

  const counted = steps.filter((s) => !s.optional);
  const doneCount = counted.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done)?.id;

  const actions: Record<Exclude<ChecklistStepId, "added">, (primary: boolean) => React.ReactNode> = {
    setup: (primary) => (
      <Link
        href={`/servers/${guildId}/setup`}
        onClick={() => track("checklist_action", { step: "setup" })}
        className={primary ? linkInk : linkOutline}
      >
        {t("checklistSteps.setup.action")} <ArrowRight size={14} aria-hidden />
      </Link>
    ),
    firstSong: (primary) => <CopyPlay primary={primary} />,
    tour: (primary) => (
      <Button
        size="sm"
        variant={primary ? "ink" : "outline"}
        onClick={() => {
          track("checklist_action", { step: "tour" });
          startTour("fleet");
        }}
      >
        {t("checklistSteps.tour.action")}
      </Button>
    ),
    fleet: (primary) => (
      <Button
        size="sm"
        variant={primary ? "ink" : "outline"}
        onClick={() => {
          track("checklist_action", { step: "fleet" });
          invites.start();
        }}
      >
        {t("checklistSteps.fleet.action")}
      </Button>
    ),
  };

  return (
    <section
      aria-labelledby="checklist-title"
      className="relative mx-4 mb-3 rounded-[4px] border-[1.5px] border-ink bg-paper/60 p-3.5 sm:mx-6 sm:p-4"
    >
      {/* Room on the right for the hide button; the steps below use the full width. */}
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 pr-9">
        <h2 id="checklist-title" className="bill text-[26px] sm:text-[28px]">
          {t("checklist.title")}
        </h2>
        <p className="text-[14px] font-semibold text-ink-2">
          <span aria-hidden>
            {t.rich("checklist.progress", {
              done: doneCount,
              total: counted.length,
              n: (chunks) => <span className="clock text-[17px] text-ink">{chunks}</span>,
            })}
          </span>
          <span className="sr-only">{t.rich("checklist.progress", { done: doneCount, total: counted.length, n: (chunks) => chunks })}</span>
        </p>
      </div>

      <ol
        className="mt-3 grid gap-2 sm:grid-cols-2 lg:[grid-template-columns:repeat(var(--steps),minmax(0,1fr))]"
        style={{ "--steps": steps.length } as React.CSSProperties}
      >
        {steps.map((step) => (
          <StepSlip key={step.id} step={step} action={step.id === "added" ? null : actions[step.id](step.id === next)} />
        ))}
      </ol>

      <div className="absolute right-2 top-2">
        <HideButton label={t("checklist.hideLabel")} onHide={onHide} />
      </div>
    </section>
  );
}

/** One step as a slip on the bill: dashed box while it's to do, a solid ink tick once it's done. */
function StepSlip({ step, action }: { step: ChecklistStep; action: React.ReactNode }) {
  const t = useTranslations("onboarding");
  return (
    <li
      className={cx(
        "flex min-w-0 items-start gap-2.5 rounded-[3px] px-3 py-2",
        step.done ? "bg-stock/60" : "border border-ink/25 bg-stock",
      )}
    >
      <span
        aria-hidden
        className={cx(
          "mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-[3px]",
          step.done ? "bg-ink text-stock" : "border-[1.5px] border-dashed border-ink/50",
        )}
      >
        {step.done ? <Check size={14} strokeWidth={3} /> : null}
      </span>
      <div className="min-w-0 flex-1">
        <p className={cx("text-[14px] font-semibold leading-snug", step.done ? "text-ink-2" : "text-ink")}>
          {t(`checklistSteps.${step.id}.label`)}
          <span className="sr-only">{step.done ? `: ${t("checklist.stepDone")}` : ""}</span>
        </p>
        {step.done ? null : (
          <>
            <p className="mt-0.5 text-[13px] leading-snug text-ink-2">
              {step.optional ? <span className="font-semibold text-ink-3">{t("checklist.optional")} · </span> : null}
              {t(`checklistSteps.${step.id}.detail`)}
            </p>
            {action ? <div className="mt-2">{action}</div> : null}
          </>
        )}
      </div>
    </li>
  );
}

/** "Copy /play", with a visible "Copied" (and a plain fallback when the clipboard is blocked). */
function CopyPlay({ primary }: { primary: boolean }) {
  const t = useTranslations("onboarding");
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (state !== "copied") return;
    const t = setTimeout(() => setState("idle"), 2500);
    return () => clearTimeout(t);
  }, [state]);
  const copy = async () => {
    track("checklist_action", { step: "firstSong" });
    try {
      await navigator.clipboard.writeText("/play");
      setState("copied");
    } catch {
      setState("failed");
    }
  };
  return (
    <>
      <Button size="sm" variant={primary ? "ink" : "outline"} onClick={() => void copy()}>
        {state === "copied" ? <Check size={14} strokeWidth={3} aria-hidden /> : <Copy size={14} aria-hidden />}
        {state === "copied" ? t("checklist.copied") : t("checklistSteps.firstSong.action")}
      </Button>
      <p role="status" className={state === "failed" ? "mt-1.5 text-[12.5px] text-ink-2" : "sr-only"}>
        {state === "copied" ? t("checklist.copied") : state === "failed" ? t("checklist.copyFailed") : ""}
      </p>
    </>
  );
}

// ── Settings page ───────────────────────────────────────────────────────────

/**
 * Top of Settings, for members who can run quick setup on a server that isn't
 * set up yet. Hidden per server once dismissed. `data` is the GET /setup
 * answer Settings already holds (null while loading), so it isn't fetched twice.
 */
export function SetupBanner({ data }: { data: SetupState | null }) {
  const t = useTranslations("onboarding");
  const { guildId } = useGuildLive();
  const [prompt, hide] = usePrompt(guildId, "settings");
  // Only where a dismissal can be remembered (promptState): never a banner that comes back on every visit.
  if (prompt !== "shown" || !data || !data.canApply || data.setUp) return null;
  return (
    <div className="mt-5 flex items-start gap-3 rounded-[4px] border-[1.5px] border-dashed border-ink/50 bg-paper/50 py-3 pl-4 pr-2 sm:items-center">
      <div className="flex min-w-0 flex-1 flex-col gap-x-5 gap-y-2.5 sm:flex-row sm:items-center">
        <p className="min-w-0 flex-1 text-[14px] leading-snug text-ink-2">
          <span className="font-semibold text-ink">{t("entry.bannerTitle")}</span> {t("entry.bannerBody")}
        </p>
        <Link href={`/servers/${guildId}/setup`} className={cx(linkInk, "self-start sm:self-auto")}>
          {t("entry.bannerAction")} <ArrowRight size={14} aria-hidden />
        </Link>
      </div>
      <HideButton label={t("entry.bannerHide")} onHide={hide} />
    </div>
  );
}
