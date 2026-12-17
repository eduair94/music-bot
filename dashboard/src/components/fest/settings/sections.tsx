"use client";

/**
 * The bodies of each settings section. Each reads and writes the page draft
 * through `get`/`set`; saving and the footer live in SettingsScreen.
 */
import { AlertTriangle, ArrowUpRight, Volume2 } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { stage } from "@/lib/dash/stages";
import type { FleetInstance, GuildMeta } from "@/lib/dash/types";
import type { Messages } from "@/i18n/catalog";
import { FieldRow, Select, Switch, TextInput, cx } from "../ui";
import { ChannelOptions, ChannelSet, ChipList, FieldError, ListAdder, NumberField, PercentField } from "./controls";
import type { ChannelOption } from "./controls";
import type { StageChannelScope } from "./stageChannels";
import { FEATURE_MODULES } from "../../../../../shared/featureModules";
import { MAX_QUEUE_SIZE_SETTING } from "../../../../../shared/queueLimits";
import { fmtSeconds, LANGUAGES, LEAVE_PRESETS, list, normLanguage, num, stageColourKey, stay247Of, type Doc } from "./model";

export interface SectionProps {
  get: (k: string) => unknown;
  set: (k: string, v: unknown) => void;
  errors: Record<string, string>;
  readOnly: boolean;
  /** The recommended value of each field (model.ts recommendedValues); null until GET /setup has answered. */
  recommended: Readonly<Doc> | null;
}

export function voiceOptions(meta: GuildMeta | null): ChannelOption[] {
  return (meta?.voiceChannels ?? []).map((c) => ({ id: c.id, name: c.name, group: c.parentName }));
}

export function textOptions(meta: GuildMeta | null): ChannelOption[] {
  return (meta?.textChannels ?? []).map((c) => ({ id: c.id, name: c.name }));
}

const PERCENT_KEYS = new Set(["defaultVolume", "maxVolume", "voteSkipPercentage"]);

/**
 * "Recommended: X" for each field that has a recommended value; nothing while the values are unknown.
 * X reads like the setup wizard words it ("70%", "10 minutes", "On", "Automatic").
 */
function useRecommendedHints(recommended: Readonly<Doc> | null): (key: string) => string | undefined {
  const t = useTranslations("settings");
  const format = useFormatter();
  const duration = (sec: number) => {
    if (sec < 60) return t("voice.duration.seconds", { count: sec });
    if (sec === 3600) return t("voice.duration.hour");
    return t("voice.duration.minutes", { count: Math.round(sec / 60) });
  };
  const label = (key: string, value: unknown): string => {
    if (PERCENT_KEYS.has(key)) return format.number(Number(value) / 100, { style: "percent", maximumFractionDigits: 2 });
    if (typeof value === "boolean") return value ? t("values.on") : t("values.off");
    switch (key) {
      case "language": {
        if (value === "auto") return t("look.language.auto");
        const lang = LANGUAGES.find((l) => l.code === normLanguage(value));
        if (!lang) return String(value);
        const english = t(`look.languageNames.${lang.code as LanguageCode}`);
        return lang.native === english ? lang.native : `${lang.native} · ${english}`;
      }
      case "maxQueueSize":
        return t("values.songs", { count: Number(value) });
      case "maxSongDuration":
        return Number(value) === 0 ? t("values.noLimit") : duration(Number(value));
      case "autoLeaveTimeout":
        return duration(Number(value));
      default:
        return String(value);
    }
  };
  return (key) => (recommended && key in recommended ? t("help.recommended", { value: label(key, recommended[key]) }) : undefined);
}

/** A bot language code with a name in the catalog (settings.look.languageNames). */
type LanguageCode = keyof Messages["settings"]["look"]["languageNames"];

// ── Playback ────────────────────────────────────────────────────────────────

export function PlaybackFields({ get, set, errors, readOnly, recommended }: SectionProps) {
  const t = useTranslations("settings.playback");
  const rec = useRecommendedHints(recommended);
  const maxSec = num(get("maxSongDuration"), Number.NaN);
  const minutes = Number.isFinite(maxSec) ? Math.round((maxSec / 60) * 100) / 100 : Number.NaN;
  return (
    <>
      <FieldRow
        label={t("defaultVolume.label")}
        htmlFor="defaultVolume"
        hint={t("defaultVolume.hint")}
        recommended={rec("defaultVolume")}
        data-tour="settings.field"
      >
        <PercentField
          id="defaultVolume"
          label={t("defaultVolume.label")}
          value={num(get("defaultVolume"), 80)}
          onChange={(v) => set("defaultVolume", v)}
          disabled={readOnly}
          error={errors.defaultVolume}
        />
      </FieldRow>
      <FieldRow label={t("maxVolume.label")} htmlFor="maxVolume" hint={t("maxVolume.hint")} recommended={rec("maxVolume")}>
        <PercentField
          id="maxVolume"
          label={t("maxVolume.label")}
          value={num(get("maxVolume"), 100)}
          onChange={(v) => set("maxVolume", v)}
          disabled={readOnly}
          error={errors.maxVolume}
        />
      </FieldRow>
      <FieldRow label={t("queueLimit.label")} htmlFor="maxQueueSize" hint={t("queueLimit.hint")} recommended={rec("maxQueueSize")}>
        <NumberField
          id="maxQueueSize"
          value={num(get("maxQueueSize"), Number.NaN)}
          min={1}
          max={MAX_QUEUE_SIZE_SETTING}
          suffix={t("queueLimit.suffix")}
          onChange={(v) => set("maxQueueSize", v)}
          disabled={readOnly}
          error={errors.maxQueueSize}
        />
      </FieldRow>
      <FieldRow
        label={t("longestSong.label")}
        htmlFor="maxSongDuration"
        hint={t("longestSong.hint")}
        recommended={rec("maxSongDuration")}
      >
        <NumberField
          id="maxSongDuration"
          value={minutes}
          min={0}
          suffix={t("longestSong.suffix")}
          onChange={(v) => set("maxSongDuration", Number.isFinite(v) ? v * 60 : Number.NaN)}
          disabled={readOnly}
          error={errors.maxSongDuration}
        />
      </FieldRow>
      <FieldRow label={t("duplicates.label")} hint={t("duplicates.hint")} recommended={rec("preventDuplicates")}>
        <div className="flex sm:justify-end">
          <Switch
            label={t("duplicates.label")}
            checked={Boolean(get("preventDuplicates"))}
            onChange={(v) => set("preventDuplicates", v)}
            disabled={readOnly}
          />
        </div>
      </FieldRow>
      <FieldRow label={t("autoplay.label")} hint={t("autoplay.hint")} recommended={rec("autoplay")}>
        <div className="flex sm:justify-end">
          <Switch label={t("autoplay.label")} checked={Boolean(get("autoplay"))} onChange={(v) => set("autoplay", v)} disabled={readOnly} />
        </div>
      </FieldRow>
      <FieldRow
        label={t("voteSkip.label")}
        htmlFor="voteSkipPercentage"
        hint={t("voteSkip.hint")}
        recommended={rec("voteSkipPercentage")}
      >
        <PercentField
          id="voteSkipPercentage"
          label={t("voteSkip.control")}
          value={num(get("voteSkipPercentage"), 50)}
          min={1}
          onChange={(v) => set("voteSkipPercentage", v)}
          disabled={readOnly}
          error={errors.voteSkipPercentage}
        />
      </FieldRow>
      <FieldRow label={t("crossfade.label")} htmlFor="crossfadeSeconds" hint={t("crossfade.hint")}>
        <NumberField
          id="crossfadeSeconds"
          value={num(get("crossfadeSeconds") ?? 0, Number.NaN)}
          min={0}
          max={12}
          suffix={t("crossfade.suffix")}
          onChange={(v) => set("crossfadeSeconds", v)}
          disabled={readOnly}
          error={errors.crossfadeSeconds}
        />
      </FieldRow>
    </>
  );
}

// ── Voice ───────────────────────────────────────────────────────────────────

export function VoiceFields({ get, set, errors, readOnly, recommended, meta }: SectionProps & { meta: GuildMeta | null }) {
  const t = useTranslations("settings.voice");
  const rec = useRecommendedHints(recommended);
  const timeout = num(get("autoLeaveTimeout"), 300);
  const presets =
    LEAVE_PRESETS.includes(timeout) || !Number.isFinite(timeout) ? LEAVE_PRESETS : [...LEAVE_PRESETS, timeout].sort((a, b) => a - b);
  const s247 = stay247Of(get("stay247"));
  const voice = voiceOptions(meta);
  return (
    <>
      <FieldRow label={t("leaveEmpty.label")} hint={t("leaveEmpty.hint")} recommended={rec("autoLeaveEmpty")}>
        <div className="flex sm:justify-end">
          <Switch
            label={t("leaveEmpty.label")}
            checked={Boolean(get("autoLeaveEmpty"))}
            onChange={(v) => set("autoLeaveEmpty", v)}
            disabled={readOnly}
          />
        </div>
      </FieldRow>
      <FieldRow
        label={t("leaveWait.label")}
        htmlFor="autoLeaveTimeout"
        hint={t("leaveWait.hint")}
        recommended={rec("autoLeaveTimeout")}
      >
        <Select
          id="autoLeaveTimeout"
          value={String(timeout)}
          disabled={readOnly}
          onChange={(e) => set("autoLeaveTimeout", Number(e.target.value))}
        >
          {presets.map((p) => {
            const d = fmtSeconds(p);
            return (
              <option key={p} value={p}>
                {t(`duration.${d.key}`, d.values)}
              </option>
            );
          })}
        </Select>
        <FieldError id="autoLeaveTimeout-err">{errors.autoLeaveTimeout}</FieldError>
      </FieldRow>
      <FieldRow
        label={t("stay247.label")}
        hint={t.rich("stay247.hint", {
          code: (chunks) => <code className="font-semibold text-ink">{chunks}</code>,
          link: (chunks) => (
            <Link href="/premium" className="font-semibold text-ink underline underline-offset-2 hover:no-underline">
              {chunks}
            </Link>
          ),
        })}
      >
        <p className="flex items-center gap-2 text-sm sm:justify-end">
          <span aria-hidden className={s247.enabled ? "h-2.5 w-2.5 rounded-full bg-stage-4" : "h-2.5 w-2.5 rounded-full border border-ink-3"} />
          {s247.enabled
            ? t("stay247.on", { channel: voice.find((v) => v.id === s247.voiceChannelId)?.name ?? t("stay247.itsChannel") })
            : t("stay247.off")}
        </p>
      </FieldRow>
    </>
  );
}

// ── Channels ────────────────────────────────────────────────────────────────

export function ChannelFields({ get, set, readOnly, meta }: SectionProps & { meta: GuildMeta | null }) {
  const t = useTranslations("settings.channels");
  const log = (get("logChannelId") as string | null) ?? "";
  const player = (get("playerChannelId") as string | null) ?? "";
  const text = textOptions(meta);
  return (
    <>
      <FieldRow
        label={t("text.label")}
        htmlFor="allowedTextChannels"
        hint={t("text.hint")}
      >
        <ChannelSet
          id="allowedTextChannels"
          options={text}
          value={list(get("allowedTextChannels"))}
          onChange={(v) => set("allowedTextChannels", v)}
          disabled={readOnly}
          prefix="#"
          name={t("text.name")}
          emptyLabel={t("text.empty")}
          addLabel={t("text.add")}
        />
      </FieldRow>
      <FieldRow
        label={t("voice.label")}
        htmlFor="allowedVoiceChannels"
        hint={t.rich("voice.hint", {
          link: (chunks) => (
            <a href="#stages" className="font-semibold text-ink underline underline-offset-2 hover:no-underline">
              {chunks}
            </a>
          ),
        })}
      >
        <ChannelSet
          id="allowedVoiceChannels"
          options={voiceOptions(meta)}
          value={list(get("allowedVoiceChannels"))}
          onChange={(v) => set("allowedVoiceChannels", v)}
          disabled={readOnly}
          prefix=""
          name={t("voice.name")}
          emptyLabel={t("voice.empty")}
          addLabel={t("voice.add")}
        />
      </FieldRow>
      <FieldRow label={t("log.label")} htmlFor="logChannelId" hint={t("log.hint")}>
        <Select id="logChannelId" value={log} disabled={readOnly} onChange={(e) => set("logChannelId", e.target.value || null)}>
          <option value="">{t("log.auto")}</option>
          <option value="disabled">{t("log.off")}</option>
          {text.map((c) => (
            <option key={c.id} value={c.id}>
              #{c.name}
            </option>
          ))}
          {log && log !== "disabled" && !text.some((c) => c.id === log) ? <option value={log}>{t("deletedChannel")}</option> : null}
        </Select>
      </FieldRow>
      <FieldRow label={t("player.label")} htmlFor="playerChannelId" hint={t("player.hint")}>
        <Select id="playerChannelId" value={player} disabled={readOnly} onChange={(e) => set("playerChannelId", e.target.value || null)}>
          <option value="">{t("player.auto")}</option>
          {text.map((c) => (
            <option key={c.id} value={c.id}>
              #{c.name}
            </option>
          ))}
          {player && !text.some((c) => c.id === player) ? <option value={player}>{t("deletedChannel")}</option> : null}
        </Select>
      </FieldRow>
    </>
  );
}

// ── Stages ──────────────────────────────────────────────────────────────────

/**
 * One block per bot: its home channel and the other voice channels it may
 * serve. Both decide where a bot can go, so they sit together here.
 */
export function StageRows({
  instances,
  binding,
  setBinding,
  errors,
  readOnly,
  meta,
  scope,
  allowed,
}: {
  instances: FleetInstance[];
  binding: (instance: number) => string | null;
  setBinding: (instance: number, v: string | null) => void;
  errors: Record<number, string>;
  readOnly: boolean;
  meta: GuildMeta | null;
  scope: StageChannelScope;
  /** Settings › Channels "Voice channels" (draft); empty means every channel. */
  allowed: string[];
}) {
  const t = useTranslations("settings.stages");
  const tHelp = useTranslations("settings.help");
  const voice = voiceOptions(meta);
  return (
    <>
      {instances.map((inst) => {
        const s = stage(inst.instance);
        const value = binding(inst.instance);
        const status = !inst.inGuild
          ? t("status.notInServer")
          : !inst.online
            ? t("status.offAir")
            : inst.playback?.isConnected
              ? t("status.playingIn", { channel: inst.playback.voiceChannelName ?? t("status.aVoiceChannel") })
              : t("status.bench");
        const selectId = `binding-${inst.instance}`;
        return (
          // Every bot's row carries the tour target; the tour points at the first.
          <div key={inst.instance} data-tour="settings.stages" className="border-t border-rule py-5 first:border-t-0">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,18rem)] sm:items-end sm:gap-8">
              <div className="min-w-0">
                <span
                  aria-hidden
                  className="mb-2 block h-1.5 w-24"
                  style={
                    inst.inGuild
                      ? { background: s.color }
                      : { backgroundImage: "linear-gradient(to right, #8a8378 60%, transparent 0)", backgroundSize: "12px 6px" }
                  }
                />
                <h3 className={cx("bill text-[30px]", !inst.inGuild && "text-ink-3")}>{inst.name}</h3>
                <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[13px] text-ink-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold">
                    <span aria-hidden className="h-2.5 w-2.5 rounded-[2px]" style={{ background: s.color }} />
                    {t(`colour.${stageColourKey(inst.instance)}`)}
                  </span>
                  <span aria-hidden>·</span>
                  <span>{status}</span>
                </p>
              </div>
              <div className="min-w-0 sm:w-full sm:justify-self-end">
                {inst.inGuild ? (
                  <>
                    <label htmlFor={selectId} className="block text-[13px] font-semibold text-ink">
                      {t("homeChannel")}
                    </label>
                    <p id={`${selectId}-hint`} className="mb-1.5 mt-0.5 text-[12.5px] leading-snug text-ink-3">
                      {tHelp("homeChannel")}
                    </p>
                    <Select
                      id={selectId}
                      value={value ?? ""}
                      disabled={readOnly}
                      aria-describedby={errors[inst.instance] ? `${selectId}-hint ${selectId}-err` : `${selectId}-hint`}
                      aria-invalid={errors[inst.instance] ? true : undefined}
                      onChange={(e) => setBinding(inst.instance, e.target.value || null)}
                    >
                      <option value="">{t("noHome")}</option>
                      <ChannelOptions options={voice} />
                      {value && !voice.some((c) => c.id === value) ? <option value={value}>{t("deletedChannel")}</option> : null}
                    </Select>
                    <FieldError id={`${selectId}-err`}>{errors[inst.instance]}</FieldError>
                  </>
                ) : (
                  <a
                    id={selectId}
                    href={inst.inviteUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-[4px] border border-ink px-4 text-sm font-semibold transition-colors hover:bg-ink hover:text-stock"
                  >
                    {t("inviteFirst", { bot: inst.name })} <ArrowUpRight size={14} />
                  </a>
                )}
              </div>
            </div>
            {inst.inGuild ? (
              <ServeList inst={inst} home={value} voice={voice} scope={scope} allowed={allowed} readOnly={readOnly} />
            ) : null}
          </div>
        );
      })}
    </>
  );
}

function ServeList({
  inst,
  home,
  voice,
  scope,
  allowed,
  readOnly,
}: {
  inst: FleetInstance;
  home: string | null;
  voice: ChannelOption[];
  scope: StageChannelScope;
  allowed: string[];
  readOnly: boolean;
}) {
  const t = useTranslations("settings.stages.serve");
  const n = inst.instance;
  const s = stage(n);
  const restricted = scope.ready && scope.restricted(n);
  const extras = scope.ready ? scope.extras(n) : [];
  const homeName = voice.find((c) => c.id === home)?.name ?? t("itsHome");
  const listId = `serve-${n}`;
  const groups = new Map<string, ChannelOption[]>();
  for (const c of voice) {
    if (c.id === home) continue;
    groups.set(c.group ?? "", [...(groups.get(c.group ?? "") ?? []), c]);
  }
  const blockedHome = Boolean(home && allowed.length && !allowed.includes(home));

  return (
    <div className="mt-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p id={`${listId}-label`} className="text-[13px] font-semibold text-ink">
            {t("label")}
          </p>
          <p className="mt-0.5 text-[13px] leading-snug text-ink-3">
            {!scope.ready
              ? scope.error
                ? t("loadFailed")
                : t("loading")
              : restricted
                ? home
                  ? t("onlyHomeAndTicked", { home: homeName })
                  : t("onlyTicked")
                : allowed.length
                  ? t("anyAllowed")
                  : t("anyInServer")}
          </p>
        </div>
        <label className="flex shrink-0 items-center gap-2 text-[13px] font-semibold text-ink">
          {t("anyChannel")}
          <Switch
            label={t("anySwitch", { bot: inst.name })}
            checked={!restricted}
            disabled={readOnly || !scope.ready}
            color={s.color}
            onChange={(v) => scope.setAny(n, v)}
          />
        </label>
      </div>

      {restricted ? (
        <fieldset id={listId} disabled={readOnly} aria-labelledby={`${listId}-label`} className="mt-2 min-w-0">
          {[...groups.entries()].map(([parent, chans]) => (
            <div key={parent || "none"} className="mb-1">
              {parent ? <p className="pb-0.5 pt-1.5 text-[11px] font-bold uppercase tracking-wider text-ink-3">{parent}</p> : null}
              <ul className="grid gap-x-3 sm:grid-cols-2 lg:grid-cols-3">
                {chans.map((c) => {
                  const on = extras.includes(c.id);
                  const off = allowed.length > 0 && !allowed.includes(c.id);
                  return (
                    <li key={c.id}>
                      <label
                        className={cx(
                          "flex h-8 items-center gap-2.5 rounded-[3px] px-1 text-[14px] transition-colors",
                          off && !on ? "cursor-default text-ink-3" : "cursor-pointer text-ink hover:bg-ink/[0.05]",
                          "has-[:disabled]:cursor-default has-[:disabled]:hover:bg-transparent",
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={on}
                          disabled={off && !on}
                          onChange={() => scope.toggle(n, c.id)}
                          className="h-4 w-4 shrink-0 cursor-pointer disabled:cursor-default"
                          style={{ accentColor: s.color }}
                        />
                        <Volume2 size={14} className="shrink-0 text-ink-3" aria-hidden />
                        <span className="truncate">{c.name}</span>
                        {off ? <span className="shrink-0 text-[11.5px] text-ink-3">{t("offUnderChannels")}</span> : null}
                      </label>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          {!home && extras.length === 0 ? (
            <p className="mt-1 flex items-start gap-1.5 text-[12.5px] font-semibold leading-snug text-now">
              <AlertTriangle size={14} className="mt-px shrink-0" aria-hidden />
              {t("tickOne", { bot: inst.name })}
            </p>
          ) : null}
        </fieldset>
      ) : null}

      {scope.ready && scope.homeMissing(n) ? (
        <p className="mt-2 flex flex-wrap items-start gap-x-2 gap-y-1 text-[12.5px] font-semibold leading-snug text-now">
          <AlertTriangle size={14} className="mt-px shrink-0" aria-hidden />
          <span>{t("homeMissing", { home: homeName, bot: inst.name })}</span>
          {readOnly ? null : (
            <button type="button" onClick={() => scope.includeHome(n)} className="text-ink underline underline-offset-2 hover:no-underline">
              {t("addIt")}
            </button>
          )}
        </p>
      ) : blockedHome ? (
        <p className="mt-2 flex items-start gap-1.5 text-[12.5px] font-semibold leading-snug text-now">
          <AlertTriangle size={14} className="mt-px shrink-0" aria-hidden />
          {t("homeBlocked", { home: homeName, bot: inst.name })}
        </p>
      ) : null}
    </div>
  );
}

// ── Language & look ─────────────────────────────────────────────────────────

export function LookFields({ get, set, errors, readOnly, recommended }: SectionProps) {
  const t = useTranslations("settings.look");
  const rec = useRecommendedHints(recommended);
  const lang = normLanguage(get("language"));
  const known = lang === "auto" || LANGUAGES.some((l) => l.code === lang);
  const color = typeof get("embedColor") === "string" ? (get("embedColor") as string) : "";
  const valid = /^#[0-9a-f]{6}$/i.test(color);
  return (
    <>
      <FieldRow
        label={t("language.label")}
        htmlFor="language"
        hint={t("language.hint")}
        recommended={rec("language")}
      >
        <Select id="language" value={lang} disabled={readOnly} onChange={(e) => set("language", e.target.value)}>
          <option value="auto">{t("language.auto")}</option>
          {LANGUAGES.map((l) => {
            // Native name as is; the gloss after it in the reader's language.
            const english = t(`languageNames.${l.code as LanguageCode}`);
            return (
              <option key={l.code} value={l.code}>
                {l.native === english ? l.native : `${l.native} · ${english}`}
              </option>
            );
          })}
          {!known ? <option value={lang}>{lang}</option> : null}
        </Select>
      </FieldRow>
      <FieldRow label={t("color.label")} htmlFor="embedColor" hint={t("color.hint")}>
        <div className="flex items-center gap-2">
          <input
            type="color"
            aria-label={t("color.picker")}
            value={valid ? color.toLowerCase() : "#000000"}
            disabled={readOnly}
            onChange={(e) => set("embedColor", e.target.value)}
            className="h-10 w-12 shrink-0 cursor-pointer rounded-[4px] border border-ink/30 bg-paper p-1 disabled:cursor-not-allowed disabled:opacity-55"
          />
          <TextInput
            id="embedColor"
            value={color}
            disabled={readOnly}
            maxLength={7}
            spellCheck={false}
            aria-invalid={errors.embedColor ? true : undefined}
            aria-describedby={errors.embedColor ? "embedColor-err" : "embedColor-preview"}
            onChange={(e) => {
              const v = e.target.value.trim();
              set("embedColor", v && !v.startsWith("#") ? `#${v}` : v);
            }}
            className={cx(
              "clock text-[17px] uppercase disabled:cursor-not-allowed disabled:opacity-55",
              errors.embedColor && "border-now focus:border-now",
            )}
          />
        </div>
        <FieldError id="embedColor-err">{errors.embedColor}</FieldError>
        <div
          id="embedColor-preview"
          className="mt-2.5 flex overflow-hidden rounded-[4px] bg-[#2b2d31]"
          aria-label={t("color.preview")}
        >
          <span aria-hidden className="w-1 shrink-0" style={{ background: valid ? color : "#4e5058" }} />
          <div className="min-w-0 px-3 py-2">
            <p className="text-[12px] font-semibold text-[#f2f3f5]">{t("color.nowPlaying")}</p>
            <p className="truncate text-[12.5px] text-[#b5bac1]">{t("color.sample")}</p>
          </div>
        </div>
      </FieldRow>
      <FieldRow label={t("tips.label")} hint={t("tips.hint")}>
        <div className="flex sm:justify-end">
          {/* Unset means on: servers from before the setting existed get tips. */}
          <Switch label={t("tips.label")} checked={get("tips") !== false} onChange={(v) => set("tips", v)} disabled={readOnly} />
        </div>
      </FieldRow>
    </>
  );
}

// ── Commands ────────────────────────────────────────────────────────────────

/** One switch per feature module; a module that is off answers no one, managers included. */
function ModuleSwitches({ get, set, readOnly }: SectionProps) {
  const t = useTranslations("settings.modules");
  const off = list(get("disabledModules"));
  const toggle = (id: string, on: boolean) =>
    set(
      "disabledModules",
      on ? off.filter((x) => x !== id) : [...off, id],
    );
  return (
    <>
      {FEATURE_MODULES.map((id) => (
        <FieldRow key={id} label={t(`${id}.name`)} hint={t(`${id}.description`)}>
          <div className="flex sm:justify-end">
            <Switch label={t(`${id}.name`)} checked={!off.includes(id)} onChange={(on) => toggle(id, on)} disabled={readOnly} />
          </div>
        </FieldRow>
      ))}
    </>
  );
}

export function CommandFields(props: SectionProps) {
  const { get, set, readOnly } = props;
  const t = useTranslations("settings.commands");
  const items = list(get("disabledCommands"));
  return (
    <>
    <ModuleSwitches {...props} />
    <FieldRow label={t("label")} htmlFor="disabledCommands" hint={t("hint")}>
      <ListAdder
        id="disabledCommands"
        label={t("input")}
        placeholder={t("placeholder")}
        button={t("button")}
        existing={items}
        disabled={readOnly}
        onAdd={(v) => set("disabledCommands", [...items, v])}
        parse={(raw) => {
          const v = raw.trim().replace(/^\//, "").toLowerCase();
          return /^[a-z0-9_-]{1,32}$/.test(v) ? { value: v } : { error: t("invalid") };
        }}
      />
      <div className="mt-3">
        <ChipList
          label={t("label")}
          items={items}
          emptyLabel={t("empty")}
          render={(v) => `/${v}`}
          onRemove={(v) =>
            set(
              "disabledCommands",
              items.filter((x) => x !== v),
            )
          }
          disabled={readOnly}
        />
      </div>
    </FieldRow>
    </>
  );
}

// ── Safety ──────────────────────────────────────────────────────────────────

export function SafetyFields({ get, set, readOnly }: SectionProps) {
  const t = useTranslations("settings.safety");
  const items = list(get("blacklistedUsers"));
  return (
    <FieldRow label={t("label")} htmlFor="blacklistedUsers" hint={t("hint")}>
      <ListAdder
        id="blacklistedUsers"
        label={t("input")}
        placeholder={t("placeholder")}
        button={t("button")}
        mono
        existing={items}
        disabled={readOnly}
        onAdd={(v) => set("blacklistedUsers", [...items, v])}
        parse={(raw) => {
          const v = raw.trim().replace(/^<@!?(\d+)>$/, "$1");
          return /^\d{17,20}$/.test(v) ? { value: v } : { error: t("invalid") };
        }}
      />
      <div className="mt-3">
        <ChipList
          label={t("label")}
          items={items}
          emptyLabel={t("empty")}
          render={(v) => <span className="clock text-[14px] tracking-wide">{v}</span>}
          onRemove={(v) =>
            set(
              "blacklistedUsers",
              items.filter((x) => x !== v),
            )
          }
          disabled={readOnly}
        />
      </div>
    </FieldRow>
  );
}
