import { ChatInputCommandInteraction, MessageFlags, SlashCommandBuilder } from "discord.js";
import { GuildSettingsService } from "../services/guildSettings";
import {
  addDjRole,
  djModeState,
  djUsers,
  grantDj,
  removeDjRole,
  revokeDj,
  setDjExemptions,
  setDjMode,
  type DjChange,
  type DjExemptions
} from "../shared/djMode";
import { resolveConfig, type PermissionConfig } from "../shared/permissions";
import { mention } from "../structs/commandRegistry";
import { logAction } from "../utils/actionLog";
import { i18n } from "../utils/i18n";
import { denialMessage, djVerdict } from "../utils/permissions";
import { settingsVerdict } from "./settings/permissions";

/**
 * /dj — DJ-only mode, DJ roles and DJs by name, from Discord. It edits the
 * same permission rules as the dashboard (shared/djMode.ts explains how).
 * `options` switches the ways through DJ-only mode (requester, alone with the
 * bot, votes). `status` is open to everyone; every change follows the
 * server's "settings" rule, like /settings.
 */

const EPHEMERAL = MessageFlags.Ephemeral;
const NO_PINGS = { parse: [] as [] };
const MAX_LISTED = 15;

const roleMention = (id: string) => `<@&${id}>`;
const userMention = (id: string) => `<@${id}>`;

function listed(ids: string[], format: (id: string) => string): string {
  if (ids.length === 0) return i18n.__("dj.none");
  const shown = ids.slice(0, MAX_LISTED).map(format).join(", ");
  return ids.length > MAX_LISTED ? `${shown} ${i18n.__mf("dj.more", { count: ids.length - MAX_LISTED })}` : shown;
}

/** What members who are not DJs may still do under DJ-only mode. */
function waysThrough(config: PermissionConfig): string[] {
  return [
    config.options.requesterCanSkipOwn ? i18n.__("dj.wayRequester") : null,
    config.options.aloneIsDj ? i18n.__("dj.wayAlone") : null,
    config.options.voteSkip.enabled ? i18n.__mf("dj.wayVote", { percentage: config.options.voteSkip.percentage }) : null
  ].filter((way): way is string => Boolean(way));
}

function waysLine(config: PermissionConfig): string {
  const ways = waysThrough(config);
  return ways.length ? i18n.__mf("dj.alsoAllowed", { ways: ways.join(", ") }) : i18n.__("dj.noWays");
}

async function status(interaction: ChatInputCommandInteraction<"cached">, config: PermissionConfig): Promise<string> {
  const state = djModeState(config);
  const you = await djVerdict(interaction, "skip");
  const ways = waysThrough(config);
  return [
    `### 🎧 ${i18n.__("dj.statusTitle")}`,
    `**${i18n.__("dj.modeLabel")}:** ${i18n.__(`dj.state.${state}`)}`,
    `**${i18n.__("dj.rolesLabel")}:** ${listed(config.djRoles, roleMention)}`,
    `**${i18n.__("dj.usersLabel")}:** ${listed(djUsers(config), userMention)}`,
    state === "off" ? "" : `-# ${i18n.__("dj.adminsAlways")}${ways.length ? ` ${i18n.__mf("dj.alsoAllowed", { ways: ways.join(", ") })}` : ""}`,
    you.ok ? `✅ ${i18n.__("dj.youAreDj")}` : `➖ ${i18n.__("dj.youAreNotDj")}`,
    `-# ${i18n.__mf("dj.howTo", { mode: mention("dj", "mode"), give: mention("dj", "give"), options: mention("dj", "options") })}`
  ]
    .filter(Boolean)
    .join("\n");
}

const REFUSAL: Record<Exclude<DjChange, { ok: true }>["reason"], string> = {
  already: "dj.already",
  notDj: "dj.notDj",
  full: "dj.full"
};

export default {
  data: new SlashCommandBuilder()
    .setName("dj")
    .setDescription(i18n.__("dj.description"))
    .addSubcommand((sub) => sub.setName("status").setDescription(i18n.__("dj.status.description")))
    .addSubcommand((sub) =>
      sub
        .setName("mode")
        .setDescription(i18n.__("dj.mode.description"))
        .addBooleanOption((opt) => opt.setName("enabled").setDescription(i18n.__("dj.mode.optionEnabled")).setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName("give")
        .setDescription(i18n.__("dj.give.description"))
        .addUserOption((opt) => opt.setName("member").setDescription(i18n.__("dj.give.optionMember")).setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName("take")
        .setDescription(i18n.__("dj.take.description"))
        .addUserOption((opt) => opt.setName("member").setDescription(i18n.__("dj.take.optionMember")).setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName("role")
        .setDescription(i18n.__("dj.role.description"))
        .addRoleOption((opt) => opt.setName("add").setDescription(i18n.__("dj.role.optionAdd")))
        .addRoleOption((opt) => opt.setName("remove").setDescription(i18n.__("dj.role.optionRemove")))
    )
    .addSubcommand((sub) =>
      sub
        .setName("options")
        .setDescription(i18n.__("dj.options.description"))
        .addBooleanOption((opt) => opt.setName("requester").setDescription(i18n.__("dj.options.optionRequester")))
        .addBooleanOption((opt) => opt.setName("alone").setDescription(i18n.__("dj.options.optionAlone")))
        .addBooleanOption((opt) => opt.setName("vote").setDescription(i18n.__("dj.options.optionVote")))
        .addIntegerOption((opt) =>
          opt.setName("votepercent").setDescription(i18n.__("dj.options.optionVotePercent")).setMinValue(1).setMaxValue(100)
        )
    ),
  cooldown: 3,
  category: "settings",

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.inCachedGuild()) return;
    const sub = interaction.options.getSubcommand();
    const settingsService = GuildSettingsService.getInstance();
    const settings = await settingsService.getSettings(interaction.guildId);
    const config = resolveConfig(settings);

    if (sub === "status") {
      return interaction.reply({ content: await status(interaction, config), flags: EPHEMERAL, allowedMentions: NO_PINGS });
    }

    const verdict = await settingsVerdict(interaction);
    if (!verdict.ok) return interaction.reply({ content: denialMessage(verdict), flags: EPHEMERAL });

    let change: DjChange;
    let done: string;
    // For the server's log channel, in the server's language; names, not mentions (the log must not ping).
    let logged: () => string;
    // The legacy single DJ role (/settings djrole) goes when it is removed here.
    let clearLegacyRole = false;

    if (sub === "mode") {
      const on = interaction.options.getBoolean("enabled", true);
      change = { ok: true, config: setDjMode(config, on) };
      done = on
        ? `🎧 ${i18n.__("dj.modeOn")}${config.djRoles.length === 0 && djUsers(config).length === 0 ? `\n-# ${i18n.__mf("dj.noDjsYet", { give: mention("dj", "give"), role: mention("dj", "role") })}` : ""}`
        : `🔓 ${i18n.__("dj.modeOff")}`;
      logged = () => i18n.__(on ? "dj.logModeOn" : "dj.logModeOff");
    } else if (sub === "options") {
      const exemptions: DjExemptions = {
        requesterCanSkipOwn: interaction.options.getBoolean("requester") ?? undefined,
        aloneIsDj: interaction.options.getBoolean("alone") ?? undefined,
        voteSkip: interaction.options.getBoolean("vote") ?? undefined,
        votePercentage: interaction.options.getInteger("votepercent") ?? undefined
      };
      // No option picked: show how things stand.
      if (Object.values(exemptions).every((value) => value === undefined)) {
        return interaction.reply({ content: await status(interaction, config), flags: EPHEMERAL, allowedMentions: NO_PINGS });
      }
      change = setDjExemptions(config, exemptions);
      const after = change.ok ? change.config : config;
      done = `✅ ${waysLine(after)}`;
      logged = () => waysLine(after);
    } else if (sub === "give" || sub === "take") {
      const user = interaction.options.getUser("member", true);
      if (user.bot) return interaction.reply({ content: `❌ ${i18n.__("dj.notBots")}`, flags: EPHEMERAL });
      change = sub === "give" ? grantDj(config, user.id) : revokeDj(config, user.id);
      done = `✅ ${i18n.__mf(sub === "give" ? "dj.given" : "dj.taken", { user: userMention(user.id) })}`;
      logged = () => i18n.__mf(sub === "give" ? "dj.given" : "dj.taken", { user: `**${user.username}**` });
    } else {
      const add = interaction.options.getRole("add");
      const remove = interaction.options.getRole("remove");
      if (!add && !remove) {
        return interaction.reply({ content: `**${i18n.__("dj.rolesLabel")}:** ${listed(config.djRoles, roleMention)}`, flags: EPHEMERAL, allowedMentions: NO_PINGS });
      }
      let next: DjChange = { ok: true, config };
      if (remove) {
        next = removeDjRole(config, remove.id);
        clearLegacyRole = next.ok && settings.djRoleId === remove.id;
      }
      if (next.ok && add) next = addDjRole(next.config, add.id);
      change = next;
      done = [
        add ? `✅ ${i18n.__mf("dj.roleAdded", { role: roleMention(add.id) })}` : "",
        remove ? `✅ ${i18n.__mf("dj.roleRemoved", { role: roleMention(remove.id) })}` : ""
      ]
        .filter(Boolean)
        .join("\n");
      logged = () =>
        [add ? i18n.__mf("dj.roleAdded", { role: `**@${add.name}**` }) : "", remove ? i18n.__mf("dj.roleRemoved", { role: `**@${remove.name}**` }) : ""]
          .filter(Boolean)
          .join(" · ");
    }

    if (!change.ok) {
      return interaction.reply({ content: `ℹ️ ${i18n.__(REFUSAL[change.reason])}`, flags: EPHEMERAL, allowedMentions: NO_PINGS });
    }

    const saved = await settingsService.updateSettings(interaction.guildId, {
      permissionConfig: change.config,
      ...(clearLegacyRole ? { djRoleId: null } : {})
    });
    if (!saved) return interaction.reply({ content: `⚠️ ${i18n.__("dj.saveFailed")}`, flags: EPHEMERAL });

    await interaction.reply({ content: done, flags: EPHEMERAL, allowedMentions: NO_PINGS });
    return logAction(interaction.guild, interaction.user, "setting_change", logged);
  }
};
