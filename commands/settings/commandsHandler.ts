import { AutocompleteInteraction, MessageFlags } from "discord.js";
import { commands as registeredCommands, mention } from "../../structs/commandRegistry";
import { i18n } from "../../utils/i18n";
import { SettingsHandlerContext } from "./types";

/**
 * /settings commands [disable] [enable] [everything] — turn single commands
 * off for members without Manage Server (managers keep them, see
 * utils/serverRules.ts). Replaces /commanddisable, /commandenable,
 * /commanddisableall and /commandenableall, which spent four of Discord's
 * 100 global command slots on one setting.
 */

/** Never turned off: without them nobody could turn anything back on, or get help. */
export const PROTECTED_COMMANDS: ReadonlySet<string> = new Set(["settings", "help", "setup"]);

export type CommandToggle =
  | { kind: "disable"; name: string }
  | { kind: "enable"; name: string }
  | { kind: "disableAll" }
  | { kind: "enableAll" };

export type ToggleOutcome =
  | { ok: true; disabled: string[]; changed: number }
  | { ok: false; reason: "protected" | "unknown" | "alreadyOff" | "alreadyOn" };

/** The server's disabled commands after a toggle. Pure. */
export function applyCommandToggle(current: readonly string[], toggle: CommandToggle, known: readonly string[]): ToggleOutcome {
  const disabled = [...new Set(current)];
  switch (toggle.kind) {
    case "disable": {
      if (PROTECTED_COMMANDS.has(toggle.name)) return { ok: false, reason: "protected" };
      if (!known.includes(toggle.name)) return { ok: false, reason: "unknown" };
      if (disabled.includes(toggle.name)) return { ok: false, reason: "alreadyOff" };
      return { ok: true, disabled: [...disabled, toggle.name], changed: 1 };
    }
    case "enable": {
      if (!disabled.includes(toggle.name)) return { ok: false, reason: "alreadyOn" };
      return { ok: true, disabled: disabled.filter((name) => name !== toggle.name), changed: 1 };
    }
    case "disableAll": {
      const all = known.filter((name) => !PROTECTED_COMMANDS.has(name));
      return { ok: true, disabled: all, changed: all.filter((name) => !disabled.includes(name)).length };
    }
    case "enableAll":
      return { ok: true, disabled: [], changed: disabled.length };
  }
}

/** Command names typed in `disable` / `enable`. */
export async function autocompleteCommands(interaction: AutocompleteInteraction, disabled: readonly string[]): Promise<void> {
  const focused = interaction.options.getFocused(true);
  const typed = String(focused.value ?? "").toLowerCase();
  const pool =
    focused.name === "enable"
      ? [...disabled]
      : [...registeredCommands.keys()].filter((name) => !PROTECTED_COMMANDS.has(name) && !disabled.includes(name));
  const names = pool
    .filter((name) => name.includes(typed))
    .sort()
    .slice(0, 25);
  await interaction.respond(names.map((name) => ({ name: `/${name}`, value: name })));
}

export async function handleCommands({ interaction, guildId, settings, settingsService }: SettingsHandlerContext) {
  const say = (content: string) => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  const disableName = interaction.options.getString("disable")?.replace(/^\//, "").toLowerCase();
  const enableName = interaction.options.getString("enable")?.replace(/^\//, "").toLowerCase();
  const everything = interaction.options.getString("everything");
  const current = settings.disabledCommands ?? [];

  const toggle: CommandToggle | null = disableName
    ? { kind: "disable", name: disableName }
    : enableName
      ? { kind: "enable", name: enableName }
      : everything === "off"
        ? { kind: "disableAll" }
        : everything === "on"
          ? { kind: "enableAll" }
          : null;

  if (!toggle) {
    if (current.length === 0) return say(`✅ ${i18n.__("settings.commands.noneOff")}`);
    const list = current.map((name) => `\`/${name}\``).join(", ");
    return say(`🚫 ${i18n.__mf("settings.commands.status", { count: current.length, list })}`);
  }

  const outcome = applyCommandToggle(current, toggle, [...registeredCommands.keys()]);
  const shown = "name" in toggle ? `\`/${toggle.name}\`` : "";
  if (!outcome.ok) return say(`⚠️ ${i18n.__mf(`settings.commands.${outcome.reason}`, { command: shown })}`);

  await settingsService.updateSettings(guildId, { disabledCommands: outcome.disabled });
  const command = mention("settings", "commands");
  switch (toggle.kind) {
    case "disable":
      return say(`🚫 ${i18n.__mf("settings.commands.disabled", { command: shown, settings: command })}`);
    case "enable":
      return say(`✅ ${i18n.__mf("settings.commands.enabled", { command: shown })}`);
    case "disableAll":
      return say(`🚫 ${i18n.__mf("settings.commands.disabledAll", { count: outcome.changed, settings: command })}`);
    case "enableAll":
      return say(`✅ ${i18n.__mf("settings.commands.enabledAll", { count: outcome.changed })}`);
  }
}
