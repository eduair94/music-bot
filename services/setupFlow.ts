import { randomBytes } from "crypto";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  ChatInputCommandInteraction,
  ContainerBuilder,
  Guild,
  MessageComponentInteraction,
  MessageFlags,
  RoleSelectMenuBuilder,
  SeparatorSpacingSize,
  StringSelectMenuBuilder,
  type MessageActionRowComponentBuilder
} from "discord.js";
import { resolveConfig, type LegacySettingsLike } from "../shared/permissions";
import {
  PRESET_IDS,
  buildApply,
  buildUndo,
  describePreset,
  diffForSummary,
  hasLiveDjRole,
  recommendPreset,
  setupWarnings,
  type LiveRoles,
  type PresetId,
  type QuickSetupInput,
  type SettingsLike
} from "../shared/quickSetup";
import { mention } from "../structs/commandRegistry";
import { registerComponentHandler, type ComponentInteraction } from "../structs/componentRouter";
import { BOT_LOCALES, LOCALE_NAMES, i18n, type BotLocale } from "../utils/i18n";
import { canUse } from "../utils/permissions";
import { applyQuickSetupForGuild, fetchRoleMemberCountsBot, postableTextChannels, readSetupSettings, undoQuickSetupForGuild } from "./quickSetup";

/**
 * Quick setup in Discord (/setup and the welcome message's `setup:open`
 * button): the same steps and guardrails as the dashboard wizard
 * (dashboard/src/components/onboarding), one decision per screen with the
 * recommended choice preselected, a plain-language summary, and nothing saved
 * until Apply. Preset logic and the write are shared (shared/quickSetup.ts via
 * services/quickSetup.ts); this module holds the walk and draws it.
 *
 * Flow: preset → DJ role (not for Friends) → language → channel → summary →
 * done (with Undo). State lives in memory per session (`setup:<action>:<id>`
 * custom ids), 10 minutes after its last use; a press on an unknown or
 * expired session (or one from before a restart) gets a private "expired"
 * message and writes nothing. Only the primary instance registers /setup.
 *
 * Every read of the server's settings is strict (services/quickSetup
 * `readSetupSettings`, never the cache). When the database can't be reached,
 * the press changes nothing (the session goes back to how it was) and a
 * private "couldn't reach the database" line says so.
 *
 * The recommendation and the "No DJ role" warning count only a live DJ role
 * (`hasLiveDjRole`): one that still exists here and, when Discord says how
 * many have it, has members.
 *
 * Spec: docs/superpowers/specs/2026-11-29-onboarding-quick-setup-design.md §3, §5.
 */

// ---------------------------------------------------------------- types

export type SetupStep = "preset" | "role" | "language" | "channel" | "summary" | "done" | "undoConfirm" | "undone";
type WalkStep = Extract<SetupStep, "preset" | "role" | "language" | "channel" | "summary">;

/** A one-off line shown on the next view (a refused choice, a failed write). */
export interface SetupNotice {
  key: string;
  params?: Record<string, unknown>;
}

export interface SetupSession {
  id: string;
  guildId: string;
  userId: string;
  input: QuickSetupInput;
  step: SetupStep;
  expiresAt: number;
  /** The preset marked "Recommended" on the first screen. */
  recommended: PresetId;
  /** Set while a step is open as an edit from the summary ("Pick a DJ role"): Next and Back return there. */
  returnTo: "summary" | null;
  notice: SetupNotice | null;
  /** What the last Apply did, for the done view. `djRoleAdded` is read back from the saved rules. */
  result?: { noop: boolean; djRoleAdded: boolean; canUndo: boolean };
  /** The undo being confirmed: where "Keep it" returns to and what the confirmation warns about. */
  undo?: { from: SetupStep; editedSince: boolean; appliedAt: string };
}

export type Translate = (key: string, params?: Record<string, unknown>) => string;

export interface SetupViewContext {
  t: Translate;
  guildName: string;
  /** The server's settings with the schema defaults filled in (services/quickSetup `readSetupSettings`). */
  current: SettingsLike;
  /** The server's role ids now (`guild.roles.cache`): a DJ role that is gone does not count as one. */
  roleIds: LiveRoles["roleIds"];
  /** Members per role; null when Discord could not say. A role missing from the map is unknown, never 0. */
  counts: Record<string, number> | null;
  now: Date;
}

// ------------------------------------------------------------- sessions

/** How long a setup stays answerable after its last press. */
export const SESSION_TTL_MS = 600_000;

const sessions = new Map<string, SetupSession>();

function sweep(now = Date.now()): void {
  for (const [id, session] of sessions) if (session.expiresAt <= now) sessions.delete(id);
}

/** A live session, or null when it is unknown or expired (expired ones are dropped on the way). */
export function getSetupSession(id: string | undefined): SetupSession | null {
  sweep();
  return (id && sessions.get(id)) || null;
}

/** Forget every session (tests). */
export function clearSetupSessions(): void {
  sessions.clear();
}

function createSession(fields: Pick<SetupSession, "guildId" | "userId" | "input" | "recommended">): SetupSession {
  sweep();
  const session: SetupSession = {
    ...fields,
    id: randomBytes(6).toString("hex"),
    step: "preset",
    expiresAt: Date.now() + SESSION_TTL_MS,
    returnTo: null,
    notice: null
  };
  sessions.set(session.id, session);
  return session;
}

/** Run tasks with the same key one after another (a double-clicked Apply sees the first one's write). */
const queues = new Map<string, Promise<unknown>>();
function serialized<T>(key: string, task: () => Promise<T>): Promise<T> {
  const run = (queues.get(key) ?? Promise.resolve()).then(task);
  const settled = run.then(
    () => undefined,
    () => undefined
  );
  queues.set(key, settled);
  void settled.then(() => {
    if (queues.get(key) === settled) queues.delete(key);
  });
  return run;
}

// -------------------------------------------------------------- helpers

const translate: Translate = (key, params) => (params ? i18n.__mf(key, params) : i18n.__(key));

const isBotLocale = (code: string): code is BotLocale => (BOT_LOCALES as readonly string[]).includes(code);

const currentLanguage = (current: SettingsLike): string =>
  typeof current.language === "string" && current.language ? current.language : "auto";

/** Plain `/name` in copy becomes a clickable mention once commands are registered. */
const withMentions = (text: string, ...names: string[]): string =>
  names.reduce((out, name) => out.replace(`/${name}`, mention(name)), text);

const roleMention = (id: string) => `<@&${id}>`;
const channelMention = (id: string) => `<#${id}>`;
const discordDate = (iso: string) => `<t:${Math.floor(Date.parse(iso) / 1000)}:D>`;

const usesDjRole = (preset: PresetId) => preset !== "friends";

function walkFor(preset: PresetId): WalkStep[] {
  return usesDjRole(preset) ? ["preset", "role", "language", "channel", "summary"] : ["preset", "language", "channel", "summary"];
}

/** What Apply sends: Friends never sends a DJ role (its role step was skipped). */
function effectiveInput(session: SetupSession): QuickSetupInput {
  const { preset, djRoleId, language, textChannel } = session.input;
  return { preset, djRoleId: usesDjRole(preset) ? djRoleId : null, language, textChannel };
}

const countOf = (counts: Record<string, number> | null, roleId: string): number | null =>
  counts && Object.prototype.hasOwnProperty.call(counts, roleId) ? counts[roleId] : null;

/** Bot locales, most used first (spec §5: the select keeps the most-used ones when it has to drop some). */
const LANGUAGE_USAGE_ORDER = [
  "en", "es", "pt_br", "fr", "de", "ru", "ja", "zh_cn", "ar", "id", "tr", "it", "ko", "pl",
  "nl", "vi", "uk", "th", "zh_tw", "ro", "cs", "sv", "fa", "nb", "el", "bg", "zh_sg", "mi"
];

/**
 * The language select: "auto" first, then the current value, then the other
 * bot locales most used first (any locale missing from that list after it,
 * in BOT_LOCALES order), capped at Discord's 25 options. The language step
 * points to /settings language for the rest.
 */
export function languageOptions(current: string, t: Translate = translate): { value: string; label: string }[] {
  const ordered = [...LANGUAGE_USAGE_ORDER.filter(isBotLocale), ...BOT_LOCALES];
  const codes = [...new Set<BotLocale>([...(isBotLocale(current) ? [current] : []), ...ordered])];
  return [{ value: "auto", label: t("setup.language.auto") }, ...codes.slice(0, 24).map((code) => ({ value: code, label: LOCALE_NAMES[code] }))];
}

/**
 * "Use recommended and finish": the recommended preset (Community only with a
 * live DJ role, see `hasLiveDjRole`), no new DJ role, the language and
 * channels unchanged.
 */
export function recommendedInput(memberCount: number, current: SettingsLike, roles: LiveRoles): QuickSetupInput {
  return {
    preset: recommendPreset(memberCount, hasLiveDjRole(current, roles)),
    djRoleId: null,
    language: currentLanguage(current),
    textChannel: "keep"
  };
}

const hasDjRoles = (current: SettingsLike): boolean => resolveConfig(current as LegacySettingsLike).djRoles.length > 0;

/**
 * What `hasLiveDjRole` needs: the server's roles as cached now, and the member
 * counts when there is a DJ role to check (one REST call, skipped otherwise).
 */
async function liveRoles(guild: Guild, current: SettingsLike): Promise<LiveRoles> {
  return { roleIds: guild.roles.cache, counts: hasDjRoles(current) ? await fetchRoleMemberCountsBot(guild) : null };
}

async function recommendationFor(guild: Guild, current: SettingsLike): Promise<PresetId> {
  return recommendPreset(guild.memberCount, hasLiveDjRole(current, await liveRoles(guild, current)));
}

/** The settings could not be read (database down or unreachable): the press changes nothing and says so. */
class SetupDbError extends Error {
  constructor() {
    super("The server's settings could not be read");
  }
}

/** The server's settings read strictly, or a SetupDbError. */
async function settingsOf(guildId: string): Promise<SettingsLike> {
  const current = await readSetupSettings(guildId);
  if (!current) throw new SetupDbError();
  return current;
}

/** Where a new walk starts: the recommendation preselected, and the server's first DJ role that still exists. */
function initialInput(guild: Guild, current: SettingsLike, recommended: PresetId): QuickSetupInput {
  const djRoles = resolveConfig(current as LegacySettingsLike).djRoles;
  return {
    preset: recommended,
    djRoleId: djRoles.find((id) => guild.roles.cache.has(id)) ?? null,
    language: currentLanguage(current),
    textChannel: "keep"
  };
}

// ---------------------------------------------------------------- views

function languageLabel(code: string, t: Translate): string {
  if (code === "auto") return t("setup.language.auto");
  return isBotLocale(code) ? LOCALE_NAMES[code] : code;
}

function channelsLabel(value: unknown, t: Translate): string {
  const ids = Array.isArray(value) ? value.map(String) : [];
  if (!ids.length) return t("setup.value.anyChannel");
  return ids.length > 5 ? `${ids.slice(0, 5).map(channelMention).join(", ")}…` : ids.map(channelMention).join(", ");
}

function durationLabel(seconds: number, t: Translate): string {
  if (seconds < 60) return seconds === 1 ? t("setup.value.second") : t("setup.value.seconds", { count: seconds });
  if (seconds === 3600) return t("setup.value.hour");
  const minutes = Math.round(seconds / 60);
  return minutes === 1 ? t("setup.value.minute") : t("setup.value.minutes", { count: minutes });
}

/** A setting's value in plain words, as on the dashboard summary. Absent values read "Default". */
function formatValue(key: string, value: unknown, t: Translate): string {
  if (value === null || value === undefined) return t("setup.value.default");
  if (typeof value === "boolean") return t(value ? "setup.value.on" : "setup.value.off");
  const n = Number(value);
  switch (key) {
    case "maxQueueSize":
      return n === 1 ? t("setup.value.song") : t("setup.value.songs", { count: n });
    case "maxSongDuration":
      return n === 0 ? t("setup.value.noLimit") : durationLabel(n, t);
    case "autoLeaveTimeout":
      return durationLabel(n, t);
    case "defaultVolume":
      return t("setup.value.percent", { value: n });
    case "language":
      return languageLabel(String(value), t);
    case "allowedTextChannels":
      return channelsLabel(value, t);
    default:
      return String(value);
  }
}

function channelChoiceLabel(choice: string, t: Translate): string {
  if (choice === "keep") return t("setup.channel.keep");
  if (choice === "any") return t("setup.channel.any");
  return t("setup.channel.only", { channel: channelMention(choice) });
}

/**
 * The setup message for a session's current step. Pure: everything it shows
 * comes from `session` and `ctx` (tests pass a fake `t`). The summary previews
 * the write with the same `buildApply` the service runs, on the same
 * defaults-filled document, so it shows exactly what Apply will change.
 */
export function buildSetupView(session: SetupSession, ctx: SetupViewContext): ContainerBuilder {
  const { t } = ctx;
  const input = effectiveInput(session);
  const container = new ContainerBuilder().setAccentColor(0xf8aa2a);
  const text = (content: string) => container.addTextDisplayComponents((d) => d.setContent(content));
  const separator = () => container.addSeparatorComponents((s) => s.setDivider(true).setSpacing(SeparatorSpacingSize.Small));
  const row = (...components: MessageActionRowComponentBuilder[]) =>
    container.addActionRowComponents((r: ActionRowBuilder<MessageActionRowComponentBuilder>) => r.setComponents(...components));
  const id = (action: string, arg?: string) => ["setup", action, session.id, ...(arg ? [arg] : [])].join(":");
  const button = (action: string, label: string, style = ButtonStyle.Secondary, arg?: string) =>
    new ButtonBuilder().setCustomId(id(action, arg)).setLabel(label).setStyle(style);
  const presetName = (preset: PresetId) => t(`setup.preset.${preset}.name`);
  const notice = () => {
    if (session.notice) text(`⚠️ ${withMentions(t(session.notice.key, session.notice.params), "setup", "settings")}`);
  };
  const editing = session.returnTo === "summary";
  // Back and Next carry the step they were drawn on, so a queued second press can't skip a step.
  const nav = (nextLabel = t("setup.nav.next"), extra: ButtonBuilder[] = []) =>
    editing
      ? row(...extra, button("next", t("setup.nav.backToSummary"), ButtonStyle.Primary, session.step))
      : row(button("back", t("setup.nav.back"), ButtonStyle.Secondary, session.step), ...extra, button("next", nextLabel, ButtonStyle.Primary, session.step));

  const walk = walkFor(input.preset);
  const at = walk.indexOf(session.step as WalkStep);
  if (at >= 0) {
    text(`## ⚡ ${t("setup.title")}\n-# ${t("setup.progress", { step: at + 1, total: walk.length })} · ${t("setup.intro")}`);
  }

  switch (session.step) {
    case "preset": {
      text(`### ${t("setup.preset.heading")}\n${withMentions(t("setup.preset.hint"), "settings")}`);
      notice();
      text(
        PRESET_IDS.map((preset) => {
          const tag = preset === session.recommended ? ` · ⭐ ${t("setup.preset.recommended")}` : "";
          return `**${presetName(preset)}**${tag}\n${t(`setup.preset.${preset}.blurb`)}`;
        }).join("\n")
      );
      row(
        ...PRESET_IDS.map((preset) =>
          button("preset", presetName(preset), preset === session.recommended ? ButtonStyle.Primary : ButtonStyle.Secondary, preset)
        )
      );
      separator();
      text(`-# ${t("setup.preset.useRecommendedHint", { preset: presetName(session.recommended) })}`);
      row(button("rec", t("setup.preset.useRecommended"), ButtonStyle.Success).setEmoji("⚡"));

      // The last setup can still be undone (also from here, like the dashboard's first screen).
      const record = ctx.current.quickSetup as { preset?: unknown; appliedAt?: unknown } | null | undefined;
      if (buildUndo(ctx.current, ctx.now).ok && record && PRESET_IDS.includes(record.preset as PresetId)) {
        separator();
        text(t("setup.undo.offer", { preset: presetName(record.preset as PresetId), date: discordDate(String(record.appliedAt)) }));
        row(button("undo", t("setup.undo.offerButton")).setEmoji("↩️"));
      }
      break;
    }

    case "role": {
      text(`### ${t("setup.role.heading")}\n${t("setup.role.hint")}`);
      notice();
      const existing = resolveConfig(ctx.current as LegacySettingsLike).djRoles;
      const lines: string[] = [];
      if (existing.length) lines.push(t("setup.role.keeps", { roles: existing.map(roleMention).join(", ") }));
      const chosen = session.input.djRoleId;
      if (chosen) {
        lines.push(existing.includes(chosen) ? t("setup.role.alreadyDj", { role: roleMention(chosen) }) : t("setup.role.chosen", { role: roleMention(chosen) }));
        const count = countOf(ctx.counts, chosen);
        if (count === null) lines.push(`⚠️ ${t("setup.warning.role_count_unknown")}`);
        else if (count === 0) lines.push(`⚠️ ${t("setup.warning.empty_role")}`);
        else lines.push(count === 1 ? t("setup.role.member") : t("setup.role.members", { count }));
      } else {
        lines.push(`**${t("setup.role.none")}**: ${t("setup.role.noneHint")}`);
      }
      text(lines.join("\n"));
      const select = new RoleSelectMenuBuilder().setCustomId(id("role")).setPlaceholder(t("setup.role.placeholder"));
      if (chosen) select.setDefaultRoles(chosen);
      row(select);
      nav(undefined, [button("norole", t("setup.role.none"))]);
      break;
    }

    case "language": {
      text(`### ${t("setup.language.heading")}\n${t("setup.language.hint")}`);
      notice();
      const current = currentLanguage(ctx.current);
      const select = new StringSelectMenuBuilder()
        .setCustomId(id("lang"))
        .setPlaceholder(t("setup.language.placeholder"))
        .addOptions(
          languageOptions(current, t).map((option) => ({
            label: option.label,
            value: option.value,
            default: option.value === session.input.language,
            ...(option.value === current ? { description: t("setup.language.current") } : {})
          }))
        );
      row(select);
      text(`-# ${t("setup.language.more", { command: mention("settings", "language") })}`);
      nav();
      break;
    }

    case "channel": {
      text(`### ${t("setup.channel.heading")}\n${t("setup.channel.hint")}`);
      notice();
      const choice = session.input.textChannel;
      const lines = [t("setup.channel.now", { value: channelsLabel(ctx.current.allowedTextChannels, t) })];
      if (choice !== "keep" && choice !== "any") lines.push(`→ ${channelChoiceLabel(choice, t)}`);
      text(lines.join("\n"));
      row(
        button("keep", t("setup.channel.keep"), choice === "keep" ? ButtonStyle.Primary : ButtonStyle.Secondary),
        button("any", t("setup.channel.any"), choice === "any" ? ButtonStyle.Primary : ButtonStyle.Secondary)
      );
      const select = new ChannelSelectMenuBuilder()
        .setCustomId(id("chan"))
        .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setPlaceholder(t("setup.channel.placeholder"));
      if (choice !== "keep" && choice !== "any") select.setDefaultChannels(choice);
      row(select);
      nav(t("setup.nav.review"));
      break;
    }

    case "summary": {
      text(`### ${t("setup.summary.heading")}\n${t("setup.summary.hint")}`);
      const choices = [
        presetName(input.preset),
        ...(usesDjRole(input.preset) ? [input.djRoleId ? roleMention(input.djRoleId) : t("setup.role.none")] : []),
        languageLabel(input.language, t),
        channelChoiceLabel(input.textChannel, t)
      ];
      text(`-# ${t("setup.summary.choices", { choices: choices.join(" · ") })}`);
      notice();
      text(`**${t("setup.summary.members")}**\n${describePreset(input.preset).map((key) => `✅ ${t(`setup.summary.${key}`)}`).join("\n")}`);

      const warnings = setupWarnings(input, {
        currentHasDjRole: hasLiveDjRole(ctx.current, { roleIds: ctx.roleIds, counts: ctx.counts }),
        chosenRoleCount: input.djRoleId ? countOf(ctx.counts, input.djRoleId) : null
      });
      if (warnings.length) {
        text(`**${t("setup.summary.warnings")}**\n${warnings.map((w) => `⚠️ ${t(`setup.warning.${w}`)}`).join("\n")}`);
        const pickLabel = warnings.includes("no_dj_role") ? t("setup.warning.pickRole") : t("setup.warning.pickAnother");
        row(button("pickrole", pickLabel), button("friends", t("setup.warning.useFriends")));
      }

      const preview = buildApply(ctx.current, input, { surface: "discord", userId: session.userId, now: ctx.now });
      const lines: string[] = [];
      if (preview.noop) {
        lines.push(t("setup.summary.noop"));
      } else {
        const existing = resolveConfig(ctx.current as LegacySettingsLike).djRoles;
        if (input.djRoleId && !existing.includes(input.djRoleId)) {
          const added = preview.config.djRoles.includes(input.djRoleId);
          lines.push(`• ${t(added ? "setup.summary.djRoleAdded" : "setup.summary.djRoleCap", { role: roleMention(input.djRoleId) })}`);
        }
        for (const change of diffForSummary(ctx.current, preview.set)) {
          lines.push(
            `• ${t("setup.summary.change", {
              setting: t(`setup.change.${change.key}`),
              before: formatValue(change.key, change.before, t),
              after: formatValue(change.key, change.after, t)
            })}`
          );
        }
        if (!lines.length) lines.push(t("setup.summary.noChanges"));
      }
      text(`**${t("setup.summary.changes")}**\n${lines.join("\n")}`);
      separator();
      row(button("back", t("setup.nav.back"), ButtonStyle.Secondary, "summary"), button("apply", t("setup.summary.apply"), ButtonStyle.Success).setEmoji("✅"));
      text(`-# ${t("setup.summary.undoNote")}`);
      break;
    }

    case "done": {
      const result = session.result ?? { noop: false, djRoleAdded: false, canUndo: false };
      const lines = [
        result.noop ? `## ${t("setup.done.noopHeading")}` : `## ✅ ${t("setup.done.heading")}`,
        result.noop ? t("setup.done.noop") : t("setup.done.applied", { guild: ctx.guildName, preset: presetName(input.preset) })
      ];
      // Never claim the role became a DJ role unless the saved rules say so (the 25-role cap skips it),
      // and say nothing about it without an Apply result to read that from.
      if (input.djRoleId && session.result) {
        const key = result.djRoleAdded ? "setup.done.roleAdded" : "setup.done.roleSkipped";
        lines.push(withMentions(t(key, { role: roleMention(input.djRoleId) }), "settings"));
      }
      text(lines.join("\n"));
      notice();
      text(`🎵 ${t("setup.done.firstSong", { command: mention("play") })}\n-# ${t("setup.done.fineTune", { command: mention("settings") })}`);
      if (result.canUndo) row(button("undo", t("setup.done.undo")).setEmoji("↩️"));
      break;
    }

    case "undoConfirm": {
      const undo = session.undo;
      const body = [t("setup.undo.confirmBody")];
      if (undo?.editedSince) body.push(`**${t("setup.undo.editedSince", { date: discordDate(undo.appliedAt) })}**`);
      text(`### ${t("setup.undo.confirmTitle")}\n${body.join(" ")}`);
      notice();
      row(button("undoyes", t("setup.undo.confirm"), ButtonStyle.Danger), button("undono", t("setup.undo.cancel")));
      break;
    }

    case "undone": {
      text(`### ↩️ ${t("setup.undo.undoneHeading")}\n${t("setup.undo.undone")}`);
      notice();
      row(button("restart", t("setup.startAgain"), ButtonStyle.Primary));
      break;
    }
  }
  return container;
}

// --------------------------------------------------------- interactions

const NO_MENTIONS = { parse: [] as [] };

const adminsOnlyText = () => `🔒 ${withMentions(i18n.__("setup.adminsOnly"), "setup")}`;
const dbDownText = () => `⚠️ ${i18n.__("setup.dbDown")}`;

async function mayChangeSettings(interaction: ChatInputCommandInteraction<"cached"> | MessageComponentInteraction<"cached">): Promise<boolean> {
  return (await canUse(interaction, "settings")).ok;
}

/** A private plain message (expired, not yours): never "This interaction failed". */
async function replyPrivately(interaction: MessageComponentInteraction, content: string, components: ActionRowBuilder<ButtonBuilder>[] = []) {
  const payload = { content, components, flags: MessageFlags.Ephemeral, allowedMentions: NO_MENTIONS } as const;
  if (interaction.deferred || interaction.replied) return interaction.followUp(payload);
  return interaction.reply(payload);
}

function expiredReply(interaction: MessageComponentInteraction) {
  const again = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId("setup:open").setLabel(i18n.__("setup.startAgain")).setStyle(ButtonStyle.Primary)
  );
  return replyPrivately(interaction, `⏳ ${withMentions(i18n.__("setup.expired"), "setup")}`, [again]);
}

/**
 * Start the flow (/setup, or the welcome message's `setup:open` button):
 * members without the `settings` permission group get a private "only admins"
 * line, everyone else an ephemeral setup on the preset step. The reply is
 * deferred first: reading the settings and the role counts can take a moment.
 * When the settings can't be read, a private line says so and nothing starts.
 */
export async function openSetup(interaction: ChatInputCommandInteraction<"cached"> | ButtonInteraction<"cached">): Promise<void> {
  if (!(await mayChangeSettings(interaction))) {
    await interaction.reply({ content: adminsOnlyText(), flags: MessageFlags.Ephemeral, allowedMentions: NO_MENTIONS });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const guild = interaction.guild;
  const current = await readSetupSettings(guild.id);
  if (!current) {
    await interaction.editReply({ content: dbDownText(), allowedMentions: NO_MENTIONS });
    return;
  }
  const recommended = await recommendationFor(guild, current);
  const session = createSession({ guildId: guild.id, userId: interaction.user.id, recommended, input: initialInput(guild, current, recommended) });
  const view = buildSetupView(session, { t: translate, guildName: guild.name, current, roleIds: guild.roles.cache, counts: null, now: new Date() });
  await interaction.editReply({ components: [view], flags: MessageFlags.IsComponentsV2, allowedMentions: NO_MENTIONS });
}

type Press = MessageComponentInteraction<"cached">;
/** One press: update the session; `false` means it already answered and nothing should be redrawn. */
type Action = (interaction: Press, session: SetupSession, arg: string | undefined) => Promise<boolean | void> | boolean | void;

/** The member lost the settings group mid-walk: say who can, and end the session. */
async function refuse(interaction: Press, session: SetupSession): Promise<false> {
  sessions.delete(session.id);
  await interaction.followUp({ content: adminsOnlyText(), flags: MessageFlags.Ephemeral, allowedMentions: NO_MENTIONS });
  return false;
}

function goTo(session: SetupSession, step: SetupStep): void {
  session.step = step;
  session.returnTo = null;
}

type ActionName =
  | "preset"
  | "rec"
  | "role"
  | "norole"
  | "lang"
  | "keep"
  | "any"
  | "chan"
  | "next"
  | "back"
  | "pickrole"
  | "friends"
  | "apply"
  | "undo"
  | "undoyes"
  | "undono"
  | "restart";

const ACTIONS: Record<ActionName, Action> = {
  preset: (_interaction, session, arg) => {
    if (!PRESET_IDS.includes(arg as PresetId)) return;
    session.input.preset = arg as PresetId;
    goTo(session, walkFor(session.input.preset)[1]);
  },

  rec: async (interaction, session) => {
    const current = await settingsOf(session.guildId);
    session.input = recommendedInput(interaction.guild.memberCount, current, await liveRoles(interaction.guild, current));
    goTo(session, "summary");
  },

  role: (interaction, session) => {
    if (!interaction.isRoleSelectMenu()) return;
    const roleId = interaction.values[0];
    const role = interaction.roles?.get(roleId) ?? interaction.guild.roles.cache.get(roleId);
    if (!roleId || roleId === interaction.guildId || role?.managed) {
      session.notice = { key: "setup.role.invalid" };
      return;
    }
    session.input.djRoleId = roleId;
  },

  norole: (_interaction, session) => {
    session.input.djRoleId = null;
  },

  lang: async (interaction, session) => {
    if (!interaction.isStringSelectMenu()) return;
    const value = interaction.values[0];
    const current = currentLanguage(await settingsOf(session.guildId));
    if (value === current || languageOptions(current).some((option) => option.value === value)) session.input.language = value;
  },

  keep: (_interaction, session) => {
    session.input.textChannel = "keep";
  },

  any: (_interaction, session) => {
    session.input.textChannel = "any";
  },

  chan: (interaction, session) => {
    if (!interaction.isChannelSelectMenu()) return;
    const channelId = interaction.values[0];
    if (!channelId) return;
    if (!postableTextChannels(interaction.guild).some((channel) => channel.id === channelId)) {
      session.notice = { key: "setup.channel.notPostable", params: { channel: channelMention(channelId) } };
      return;
    }
    session.input.textChannel = channelId;
  },

  next: (_interaction, session, drawnOn) => {
    if (drawnOn !== session.step) return; // a queued second press: the step already moved on
    if (session.returnTo === "summary") return goTo(session, "summary");
    const walk = walkFor(session.input.preset);
    const next = walk[walk.indexOf(session.step as WalkStep) + 1];
    if (next) goTo(session, next);
  },

  back: (_interaction, session, drawnOn) => {
    if (drawnOn !== session.step) return;
    if (session.returnTo === "summary") return goTo(session, "summary");
    const walk = walkFor(session.input.preset);
    const at = walk.indexOf(session.step as WalkStep);
    goTo(session, at > 0 ? walk[at - 1] : "preset");
  },

  /** "Pick a DJ role" on a summary warning: the role step, coming back to the summary. */
  pickrole: (_interaction, session) => {
    session.step = "role";
    session.returnTo = "summary";
  },

  /** "Use Friends instead" on a summary warning: switch preset, stay on the summary. */
  friends: (_interaction, session) => {
    session.input.preset = "friends";
    goTo(session, "summary");
  },

  apply: async (interaction, session) => {
    if (!(await mayChangeSettings(interaction))) return refuse(interaction, session);
    const input = effectiveInput(session);
    // The channel picker can't filter by Bypass's own permissions: check again right before writing.
    const channel = input.textChannel;
    if (channel !== "keep" && channel !== "any" && !postableTextChannels(interaction.guild).some((c) => c.id === channel)) {
      goTo(session, "summary");
      session.notice = { key: "setup.channel.notPostable", params: { channel: channelMention(channel) } };
      return;
    }
    // Per server, so a double click (or two admins) runs one write after the other and the second is a no-op.
    const result = await serialized(`guild:${session.guildId}`, () => applyQuickSetupForGuild(interaction.guild, input, interaction.user.id));
    if (!result.ok) {
      goTo(session, "summary");
      session.notice = { key: "setup.dbDown" };
      return;
    }
    // What was saved, as the service read it back: no second read that a database blip could fail.
    const after = result.settings;
    session.result = {
      noop: result.noop,
      djRoleAdded: Boolean(input.djRoleId && resolveConfig(after as LegacySettingsLike).djRoles.includes(input.djRoleId)),
      canUndo: !result.noop || buildUndo(after, new Date()).ok
    };
    goTo(session, "done");
  },

  undo: async (_interaction, session) => {
    const current = await settingsOf(session.guildId);
    const undo = buildUndo(current, new Date());
    if (!undo.ok) {
      session.notice = { key: `setup.undo.${undo.reason}` };
      if (session.result) session.result.canUndo = false;
      return;
    }
    const record = current.quickSetup as { appliedAt?: unknown };
    session.undo = { from: session.step === "undoConfirm" ? (session.undo?.from ?? "preset") : session.step, editedSince: undo.editedSince, appliedAt: String(record.appliedAt) };
    session.step = "undoConfirm";
  },

  undoyes: async (interaction, session) => {
    if (!(await mayChangeSettings(interaction))) return refuse(interaction, session);
    const result = await serialized(`guild:${session.guildId}`, () => undoQuickSetupForGuild(interaction.guild));
    if (result.ok) {
      session.result = undefined;
      session.undo = undefined;
      return goTo(session, "undone");
    }
    if (result.reason === "db") {
      session.notice = { key: "setup.dbDown" };
      return;
    }
    session.step = session.undo?.from ?? "preset";
    session.notice = { key: `setup.undo.${result.reason}` };
    if (session.result) session.result.canUndo = false;
  },

  undono: (_interaction, session) => {
    session.step = session.undo?.from ?? "preset";
  },

  /** After an undo: begin again from the server's values as they are now. */
  restart: async (interaction, session) => {
    const current = await settingsOf(session.guildId);
    session.recommended = await recommendationFor(interaction.guild, current);
    session.input = initialInput(interaction.guild, current, session.recommended);
    session.result = undefined;
    session.undo = undefined;
    goTo(session, "preset");
  }
};

/**
 * The steps whose view draws each action's component. A press arriving while
 * the session is on another step (a double click queued behind the first
 * press) changes nothing and just redraws the current step. Apply stays
 * allowed from "done" so a double-clicked Apply still reaches the service,
 * which reports the second one as a no-op ("already applied").
 */
const DRAWN_ON: Record<ActionName, readonly SetupStep[]> = {
  preset: ["preset"],
  rec: ["preset"],
  role: ["role"],
  norole: ["role"],
  lang: ["language"],
  keep: ["channel"],
  any: ["channel"],
  chan: ["channel"],
  next: ["role", "language", "channel"],
  back: ["role", "language", "channel", "summary"],
  pickrole: ["summary"],
  friends: ["summary"],
  apply: ["summary", "done"],
  undo: ["preset", "done"],
  undoyes: ["undoConfirm"],
  undono: ["undoConfirm"],
  restart: ["undone"]
};

const isActionName = (name: string | undefined): name is ActionName =>
  typeof name === "string" && Object.prototype.hasOwnProperty.call(ACTIONS, name);

/**
 * Member counts are shown for the chosen role (role step, summary) and decide
 * whether the server's own DJ roles still count (summary warnings).
 */
function needsCounts(session: SetupSession, current: SettingsLike): boolean {
  if (session.step === "role") return Boolean(session.input.djRoleId);
  return session.step === "summary" && (Boolean(effectiveInput(session).djRoleId) || hasDjRoles(current));
}

/** Put a session back as it was before a press (in place: the map holds it), keeping its new expiry. */
function restoreSession(session: SetupSession, before: SetupSession): void {
  const expiresAt = session.expiresAt;
  for (const key of Object.keys(session)) delete (session as unknown as Record<string, unknown>)[key];
  Object.assign(session, before, { expiresAt });
}

/** Views drawn from the session alone: they still show after a write even if a re-read of the settings fails. */
const DRAWN_WITHOUT_SETTINGS: ReadonlySet<SetupStep> = new Set(["done", "undoConfirm", "undone"]);

async function redraw(interaction: Press, session: SetupSession): Promise<void> {
  const guild = interaction.guild;
  const read = await readSetupSettings(guild.id);
  if (!read && !DRAWN_WITHOUT_SETTINGS.has(session.step)) throw new SetupDbError();
  const current = read ?? {};
  const counts = needsCounts(session, current) ? await fetchRoleMemberCountsBot(guild) : null;
  const view = buildSetupView(session, { t: translate, guildName: guild.name, current, roleIds: guild.roles.cache, counts, now: new Date() });
  await interaction.editReply({ components: [view], flags: MessageFlags.IsComponentsV2, allowedMentions: NO_MENTIONS } as any);
}

/** Every `setup:` component. `setup:open` has no session (the welcome button); the rest are `setup:<action>:<session>[:arg]`. */
export async function handleSetupComponent(interaction: ComponentInteraction, args: string[]): Promise<unknown> {
  if (!interaction.isMessageComponent()) return;
  const [action, sessionId, arg] = args;
  if (!interaction.inCachedGuild()) return expiredReply(interaction);
  if (action === "open") return interaction.isButton() ? openSetup(interaction) : undefined;

  const session = getSetupSession(sessionId);
  if (!session || session.guildId !== interaction.guildId || !isActionName(action)) return expiredReply(interaction);
  if (session.userId !== interaction.user.id) {
    return replyPrivately(interaction, `🔒 ${withMentions(i18n.__("setup.notYours"), "setup")}`);
  }

  session.expiresAt = Date.now() + SESSION_TTL_MS;
  await interaction.deferUpdate();
  // One press at a time per session: each press redraws the state its own action left.
  return serialized(`session:${session.id}`, async () => {
    session.notice = null;
    // Sessions hold plain data only. A write moves to a view drawn without settings, so a
    // rollback below never hides a write that happened.
    const before = structuredClone(session);
    try {
      if (DRAWN_ON[action].includes(session.step) && (await ACTIONS[action](interaction, session, arg)) === false) return;
      await redraw(interaction, session);
    } catch (error) {
      if (!(error instanceof SetupDbError)) throw error;
      // Nothing was saved: put the session back and say so, privately.
      restoreSession(session, before);
      await interaction.followUp({ content: dbDownText(), flags: MessageFlags.Ephemeral, allowedMentions: NO_MENTIONS });
    }
  });
}

registerComponentHandler("setup", handleSetupComponent);
