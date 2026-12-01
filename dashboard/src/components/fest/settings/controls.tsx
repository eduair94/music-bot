"use client";

/**
 * Settings building blocks: the section frame with its Save/Discard footer
 * (and "Reset to recommended"), number and percent fields, channel sets and
 * add-to-list inputs. Standard controls in the bill's vocabulary (ink, stock,
 * 4px corners).
 */
import { useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { AlertCircle, Plus, RotateCcw, X } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useAssistantLift } from "../../assistant/lift";
import { Button, cx, Select, Slider, TextInput } from "../ui";
import type { SectionId } from "./model";

// ── Section frame ────────────────────────────────────────────────────────────

export function SectionFrame({
  id,
  title,
  intro,
  children,
  footer,
}: {
  id: string;
  title: string;
  intro?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      data-section={id}
      className="scroll-mt-32 border-t-2 border-ink pt-6 first:border-t-0 first:pt-8 lg:scroll-mt-24 [&+section]:mt-16"
    >
      <h2 id={`${id}-title`} className="bill text-[34px] sm:text-[40px]">
        {title}
      </h2>
      {intro ? <p className="mt-2 max-w-[62ch] text-[14px] leading-relaxed text-ink-2">{intro}</p> : null}
      <div className="mt-4 border-t border-rule">{children}</div>
      {footer}
    </section>
  );
}

/**
 * Per-section actions. Sticks to the bottom of the viewport while the section
 * has unsaved changes, so Save stays in reach on long sections and phones.
 * After a save, a SAVED stamp lands beside the buttons. A section with
 * recommended values also offers "Reset to recommended", which only fills the
 * draft: the bar then asks for Save like any other edit.
 */
export function SectionFooter({
  section,
  dirty,
  error,
  saving,
  savedAt,
  failed,
  onSave,
  onDiscard,
  onReset,
  atRecommended = false,
}: {
  section: SectionId;
  dirty: number;
  error?: string;
  saving: boolean;
  savedAt?: number;
  failed?: string;
  onSave: () => void;
  onDiscard: () => void;
  /** Absent when the section has no recommended values. */
  onReset?: () => void;
  /** The draft already holds every recommended value of the section. */
  atRecommended?: boolean;
}) {
  const t = useTranslations("settings");
  const format = useFormatter();
  const live = dirty > 0;
  const ref = useRef<HTMLDivElement>(null);
  // While it sticks to the bottom with Save / Discard, the assistant bubble rises above it.
  useAssistantLift(live, ref);
  // A clean section without recommendations ends on its last row; the bar appears once something changes.
  if (!live && !savedAt && !onReset) return null;
  return (
    <div
      ref={ref}
      className={cx(
        "flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-rule py-3",
        live &&
          "sticky bottom-0 z-10 -mx-4 border-t-2 border-t-ink bg-stock px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] shadow-[0_-10px_24px_-18px_rgb(21_21_21/0.45)] sm:mx-0 sm:px-0",
      )}
    >
      {/* Wide enough that on a phone the buttons wrap below the status instead of squeezing it. */}
      <div className={cx("flex-1 text-[13px]", live || savedAt ? "min-w-[12rem]" : "min-w-0")} aria-live="polite">
        {error && live ? (
          <p className="flex items-start gap-1.5 font-semibold text-now">
            <AlertCircle size={15} className="mt-px shrink-0" aria-hidden />
            <span>{t("footer.fixField")}</span>
          </p>
        ) : failed && live ? (
          <p className="flex items-start gap-1.5 font-semibold text-now">
            <AlertCircle size={15} className="mt-px shrink-0" aria-hidden />
            <span>{t("footer.notSaved", { reason: failed })}</span>
          </p>
        ) : live ? (
          <p className="font-semibold text-ink">
            {t("footer.unsaved", { count: dirty, section: t(`sections.${section}`) })}
          </p>
        ) : savedAt ? (
          <span
            key={savedAt}
            className="stamp-in inline-flex -rotate-2 items-baseline gap-2 rounded-[3px] border-2 border-ink px-2 pb-0.5 pt-1 text-ink"
            style={{ "--sx": "100%", "--sy": "50%" } as React.CSSProperties}
          >
            <span className="bill text-[17px]">{t("footer.saved")}</span>
            <span className="clock text-[13px]">{format.dateTime(savedAt, { hour: "2-digit", minute: "2-digit", hour12: false })}</span>
          </span>
        ) : null}
      </div>
      {live || onReset ? (
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {onReset ? (
            // Stays focusable when there is nothing to reset, so focus never drops to the page after a press.
            <Button
              variant="ghost"
              size="sm"
              aria-disabled={atRecommended || saving || undefined}
              title={atRecommended ? t("help.resetDone") : t("help.reset")}
              className="aria-disabled:cursor-default aria-disabled:text-ink-3 aria-disabled:hover:bg-transparent aria-disabled:active:scale-100"
              onClick={() => {
                if (!atRecommended && !saving) onReset();
              }}
            >
              <RotateCcw size={14} aria-hidden />
              {/* In the sticky bar on a phone the icon alone keeps Discard and Save on one line. */}
              <span className={cx(live && "max-sm:sr-only")}>{t("help.reset")}</span>
              {atRecommended ? <span className="sr-only">: {t("help.resetDone")}</span> : null}
            </Button>
          ) : null}
          {live ? (
            <>
              <Button variant="ghost" size="sm" disabled={saving} onClick={onDiscard}>
                {t("footer.discard")}
              </Button>
              <Button variant="ink" size="sm" busy={saving} disabled={Boolean(error)} onClick={onSave}>
                {t(`save.button.${section}`)}
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// ── Field helpers ────────────────────────────────────────────────────────────

export function FieldError({ id, children }: { id: string; children?: string }) {
  if (!children) return null;
  return (
    <p id={id} className="mt-1.5 flex items-start gap-1.5 text-[13px] font-semibold leading-snug text-now">
      <AlertCircle size={14} className="mt-[2px] shrink-0" aria-hidden />
      {children}
    </p>
  );
}

export function NumberField({
  id,
  value,
  onChange,
  min,
  max,
  step = 1,
  suffix,
  disabled,
  error,
}: {
  id: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  disabled?: boolean;
  error?: string;
}) {
  return (
    <div>
      <div className="flex items-center gap-2 sm:justify-end">
        <div className="w-32 shrink-0">
          <TextInput
            id={id}
            type="number"
            inputMode="numeric"
            min={min}
            max={max}
            step={step}
            value={Number.isFinite(value) ? value : ""}
            disabled={disabled}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-err` : undefined}
            onChange={(e) => onChange(e.target.value === "" ? Number.NaN : Number(e.target.value))}
            className={cx(
              "clock text-right text-[18px] disabled:cursor-not-allowed disabled:opacity-55",
              error && "border-now focus:border-now",
            )}
          />
        </div>
        {suffix ? <span className="w-12 text-sm text-ink-2">{suffix}</span> : null}
      </div>
      <FieldError id={`${id}-err`}>{error}</FieldError>
    </div>
  );
}

/** Slider with a percent readout in clock numerals. */
export function PercentField({
  id,
  label,
  value,
  onChange,
  min = 0,
  max = 100,
  step = 1,
  disabled,
  error,
}: {
  id: string;
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  error?: string;
}) {
  return (
    <div id={id}>
      <div className="flex items-center gap-3">
        <Slider label={label} value={value} min={min} max={max} step={step} onChange={onChange} disabled={disabled} />
        <output className={cx("clock w-14 shrink-0 text-right text-[22px] leading-none", error && "text-now")} aria-hidden>
          {value}%
        </output>
      </div>
      <FieldError id={`${id}-err`}>{error}</FieldError>
    </div>
  );
}

// ── Channel sets ─────────────────────────────────────────────────────────────

export interface ChannelOption {
  id: string;
  name: string;
  group?: string;
}

function grouped(options: ChannelOption[]): [string, ChannelOption[]][] {
  const map = new Map<string, ChannelOption[]>();
  for (const o of options) {
    const g = o.group ?? "";
    map.set(g, [...(map.get(g) ?? []), o]);
  }
  return [...map.entries()];
}

export function ChannelOptions({ options }: { options: ChannelOption[] }) {
  const t = useTranslations("settings.controls");
  const groups = grouped(options);
  if (groups.length === 1 && groups[0][0] === "") {
    return (
      <>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </>
    );
  }
  return (
    <>
      {groups.map(([g, opts]) => (
        <optgroup key={g || "none"} label={g || t("noCategory")}>
          {opts.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}

/** Chips for the picked channels, plus a select that adds one. Empty means every channel. */
export function ChannelSet({
  id,
  options,
  value,
  onChange,
  disabled,
  prefix,
  name: setName,
  emptyLabel,
  addLabel,
}: {
  id: string;
  options: ChannelOption[];
  value: string[];
  onChange: (v: string[]) => void;
  disabled?: boolean;
  prefix: string;
  /** What one entry is called ("text channel"), for the list's accessible name. */
  name: string;
  emptyLabel: string;
  addLabel: string;
}) {
  const t = useTranslations("settings.controls");
  const byId = new Map(options.map((o) => [o.id, o]));
  const remaining = options.filter((o) => !value.includes(o.id));
  return (
    <div>
      <ul
        className="flex flex-wrap gap-1.5"
        aria-label={value.length ? t("picked", { name: setName, count: value.length }) : t("pickedNone", { name: setName, empty: emptyLabel })}
      >
        {value.length === 0 ? (
          <li className="dashed rounded-[4px] px-2.5 py-1 text-[13px] font-semibold text-ink-2">{emptyLabel}</li>
        ) : (
          value.map((cid) => {
            const name = byId.get(cid)?.name ?? t("deletedChannel", { id: cid.slice(-4) });
            return (
              <li
                key={cid}
                className="inline-flex h-8 items-center gap-0.5 rounded-[4px] bg-ink pl-2.5 pr-0.5 text-[13px] font-semibold text-stock"
              >
                <span className="max-w-[12rem] truncate">
                  {prefix}
                  {name}
                </span>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onChange(value.filter((v) => v !== cid))}
                  aria-label={t("remove", { item: `${prefix}${name}` })}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-[3px] text-stock/75 transition-colors hover:bg-stock/15 hover:text-stock disabled:hidden"
                >
                  <X size={14} />
                </button>
              </li>
            );
          })
        )}
      </ul>
      <Select
        id={id}
        className="mt-2"
        value=""
        disabled={disabled || remaining.length === 0}
        aria-label={addLabel}
        onChange={(e) => {
          if (e.target.value) onChange([...value, e.target.value]);
        }}
      >
        <option value="">{remaining.length ? t("addOption", { label: addLabel }) : t("allPicked")}</option>
        <ChannelOptions options={remaining} />
      </Select>
    </div>
  );
}

// ── Add-to-list input (commands, user IDs) ───────────────────────────────────

export function ListAdder({
  id,
  label,
  placeholder,
  button,
  parse,
  existing,
  onAdd,
  disabled,
  mono,
}: {
  id: string;
  label: string;
  placeholder: string;
  button: string;
  parse: (raw: string) => { value?: string; error?: string };
  existing: string[];
  onAdd: (v: string) => void;
  disabled?: boolean;
  mono?: boolean;
}) {
  const t = useTranslations("settings.controls");
  const [raw, setRaw] = useState("");
  const [error, setError] = useState<string | null>(null);
  const hint = useId();
  const submit = () => {
    if (!raw.trim()) return;
    const r = parse(raw);
    if (r.error || !r.value) return setError(r.error ?? t("invalid"));
    if (existing.includes(r.value)) return setError(t("duplicate"));
    onAdd(r.value);
    setRaw("");
    setError(null);
  };
  return (
    <div>
      <div className="flex gap-2">
        <TextInput
          id={id}
          value={raw}
          disabled={disabled}
          placeholder={placeholder}
          aria-label={label}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? hint : undefined}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => {
            setRaw(e.target.value);
            if (error) setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            }
          }}
          className={cx(
            mono && "clock text-[16px] placeholder:font-[family-name:var(--font-ui)] placeholder:text-sm placeholder:font-normal",
            "disabled:cursor-not-allowed disabled:opacity-55",
            error && "border-now focus:border-now",
          )}
        />
        <Button variant="outline" size="md" disabled={disabled || !raw.trim()} onClick={submit} className="shrink-0">
          <Plus size={15} /> {button}
        </Button>
      </div>
      <FieldError id={hint}>{error ?? undefined}</FieldError>
    </div>
  );
}

export function ChipList({
  items,
  emptyLabel,
  render,
  onRemove,
  disabled,
  label,
}: {
  items: string[];
  emptyLabel: string;
  render: (v: string) => ReactNode;
  onRemove: (v: string) => void;
  disabled?: boolean;
  label: string;
}) {
  const t = useTranslations("settings.controls");
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label={label}>
      {items.length === 0 ? (
        <li className="dashed rounded-[4px] px-2.5 py-1 text-[13px] font-semibold text-ink-2">{emptyLabel}</li>
      ) : (
        items.map((v) => (
          <li
            key={v}
            className="inline-flex h-8 items-center gap-0.5 rounded-[4px] bg-ink pl-2.5 pr-0.5 text-[13px] font-semibold text-stock"
          >
            <span className="max-w-[14rem] truncate">{render(v)}</span>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onRemove(v)}
              aria-label={t("remove", { item: v })}
              className="inline-flex h-7 w-7 items-center justify-center rounded-[3px] text-stock/75 transition-colors hover:bg-stock/15 hover:text-stock disabled:hidden"
            >
              <X size={14} />
            </button>
          </li>
        ))
      )}
    </ul>
  );
}
