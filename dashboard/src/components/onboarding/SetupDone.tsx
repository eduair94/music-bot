"use client";

/**
 * After Apply: what happened (never claiming a DJ role that wasn't added),
 * the next step (type /play, with a copy button), a way to the Player, and
 * Undo. Also the undo pieces the first screen reuses ("Undo last setup").
 */
import { useEffect, useRef, useState } from "react";
import { Copy, Undo2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import type { PresetId, QuickSetupInput } from "../../../../shared/quickSetup";
import { Button } from "../fest/ui";
import { shortDate } from "./strings";

/** The button that opens the undo confirmation; focus returns to it when the confirmation is dismissed. */
export const UNDO_TRIGGER_ID = "setup-undo-trigger";

/** `stale`: the undo went through but the fresh state hasn't loaded, so nothing may be picked yet. */
export type UndoPhase = { phase: "idle" } | { phase: "confirm"; error?: string } | { phase: "busy" } | { phase: "done"; stale?: boolean };

const linkOutline =
  "inline-flex h-10 items-center justify-center rounded-[4px] border border-ink bg-paper/60 px-4 text-sm font-semibold text-ink transition-colors hover:bg-ink hover:text-stock";

/** "Undo this setup?" with its consequences; focus lands on the safe answer. */
export function UndoConfirm({
  editedSince,
  appliedAt,
  undo,
  onConfirm,
  onCancel,
}: {
  editedSince: boolean;
  appliedAt: string | null;
  undo: UndoPhase;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations("onboarding");
  const locale = useLocale();
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => cancel.current?.focus(), []);
  const busy = undo.phase === "busy";
  const error = undo.phase === "confirm" ? undo.error : undefined;
  return (
    <div role="group" aria-labelledby="setup-undo-title" className="rounded-[4px] border border-ink bg-paper p-4">
      <p id="setup-undo-title" className="text-[15px] font-semibold text-ink">
        {t("undo.confirmTitle")}
      </p>
      <p className="mt-1 text-[14px] leading-snug text-ink-2">
        {t("undo.confirmBody")}
        {editedSince && appliedAt ? <strong className="font-semibold text-ink"> {t("undo.editedSince", { date: shortDate(appliedAt, locale) })}</strong> : null}
      </p>
      {error ? (
        <p role="alert" className="mt-2 text-[14px] font-semibold text-now">
          {error}
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="danger" busy={busy} onClick={onConfirm}>
          {t("undo.confirm")}
        </Button>
        <Button ref={cancel} variant="ghost" disabled={busy} onClick={onCancel}>
          {t("undo.cancel")}
        </Button>
      </div>
    </div>
  );
}

/** First screen: the last setup can still be undone. */
export function UndoOffer({
  preset,
  appliedAt,
  undoUntil,
  editedSince,
  undo,
  onAsk,
  onConfirm,
  onCancel,
}: {
  preset: PresetId;
  appliedAt: string;
  undoUntil: string;
  editedSince: boolean;
  undo: UndoPhase;
  onAsk: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations("onboarding");
  const locale = useLocale();
  if (undo.phase === "confirm" || undo.phase === "busy") {
    return <UndoConfirm editedSince={editedSince} appliedAt={appliedAt} undo={undo} onConfirm={onConfirm} onCancel={onCancel} />;
  }
  return (
    <div className="flex flex-col gap-3 rounded-[4px] border border-ink/25 bg-paper/70 px-4 py-3.5 sm:flex-row sm:items-center sm:gap-6">
      <p className="min-w-0 flex-1 text-[14px] leading-snug text-ink-2">
        {t("undo.offer", { preset: t(`presets.${preset}.name`), date: shortDate(appliedAt, locale) })}{" "}
        {t("undo.until", { date: shortDate(undoUntil, locale) })}
      </p>
      <Button id={UNDO_TRIGGER_ID} variant="outline" onClick={onAsk} className="w-full shrink-0 sm:w-auto">
        <Undo2 size={15} aria-hidden /> {t("undo.offerTitle")}
      </Button>
    </div>
  );
}

/** Notice once an undo went through, with an optional action (retry loading the fresh state). */
export function UndoneNotice({
  text,
  actionLabel,
  onAction,
  busy,
}: {
  text?: string;
  actionLabel?: string;
  onAction?: () => void;
  busy?: boolean;
}) {
  const t = useTranslations("onboarding");
  return (
    <div role="status" className="flex flex-col gap-3 rounded-[4px] border border-ink bg-paper px-4 py-3.5 sm:flex-row sm:items-center sm:gap-6">
      <p className="min-w-0 flex-1 text-[15px] font-semibold text-ink">{text ?? t("undo.undone")}</p>
      {onAction && actionLabel ? (
        <Button variant="ink" busy={busy} onClick={onAction} className="w-full shrink-0 sm:w-auto">
          {actionLabel}
        </Button>
      ) : null}
    </div>
  );
}

export function SetupDone({
  guildId,
  guildName,
  input,
  noop,
  djRoleAdded,
  roleName,
  canUndo,
  editedSince,
  appliedAt,
  undo,
  onAskUndo,
  onConfirmUndo,
  onCancelUndo,
}: {
  guildId: string;
  guildName: string;
  input: QuickSetupInput;
  noop: boolean;
  /** The chosen role is in the saved DJ roles (false at the 25-role cap). */
  djRoleAdded: boolean;
  roleName: (id: string) => string;
  canUndo: boolean;
  editedSince: boolean;
  appliedAt: string | null;
  undo: UndoPhase;
  onAskUndo: () => void;
  onConfirmUndo: () => void;
  onCancelUndo: () => void;
}) {
  const t = useTranslations("onboarding");
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const copyPlay = async () => {
    try {
      await navigator.clipboard.writeText("/play");
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-1.5 text-[15px] leading-snug text-ink">
        <p>{noop ? t("done.noop") : t("done.applied", { preset: t(`presets.${input.preset}.name`), guild: guildName })}</p>
        {input.djRoleId ? (
          <p>{djRoleAdded ? t("done.roleAdded", { name: roleName(input.djRoleId) }) : t("done.roleSkipped", { name: roleName(input.djRoleId) })}</p>
        ) : null}
      </div>

      <div className="flex flex-col gap-4 rounded-[4px] border border-ink bg-paper p-4 sm:flex-row sm:items-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/dash/setlist.webp" alt="" width={72} height={72} className="hidden h-[72px] w-[72px] shrink-0 sm:block" />
        <div className="min-w-0 flex-1">
          <p className="text-[16px] font-semibold text-ink">{t("done.firstSong")}</p>
          {/* Announces the copy; only a failure needs to be seen (the button already says "Copied"). */}
          <p role="status" className={copy === "failed" ? "mt-0.5 text-[13px] text-ink-2" : "sr-only"}>
            {copy === "copied" ? t("done.copied") : copy === "failed" ? t("done.copyFailed") : ""}
          </p>
        </div>
        <Button variant="ink" onClick={() => void copyPlay()} className="w-full shrink-0 sm:w-auto">
          <Copy size={15} aria-hidden /> {copy === "copied" ? t("done.copied") : t("done.copy")}
        </Button>
      </div>

      <div className="flex flex-wrap gap-2">
        <Link href={`/servers/${guildId}/player`} className={linkOutline}>
          {t("done.player")}
        </Link>
        <Link href={`/servers/${guildId}/settings`} className={linkOutline}>
          {t("done.settings")}
        </Link>
      </div>

      {canUndo ? (
        <div className="border-t border-rule pt-5">
          {undo.phase === "confirm" || undo.phase === "busy" ? (
            <UndoConfirm editedSince={editedSince} appliedAt={appliedAt} undo={undo} onConfirm={onConfirmUndo} onCancel={onCancelUndo} />
          ) : (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <Button id={UNDO_TRIGGER_ID} variant="outline" onClick={onAskUndo}>
                <Undo2 size={15} aria-hidden /> {t("done.undo")}
              </Button>
              <p className="text-[13px] text-ink-3">{t("summary.undoNote")}</p>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
