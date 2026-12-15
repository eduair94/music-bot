import { MessageFlags } from "discord.js";
import { mention } from "../../structs/commandRegistry";
import { defaultMarket, marketByCode, resolveMarket } from "../../services/charts";
import { DatabaseService } from "../../services/database";
import { canPostWeekly, clearWeeklyCharts, getWeeklyCharts, marketLabel, setWeeklyCharts } from "../../services/weeklyCharts";
import { safeText } from "../../utils/format";
import { i18n } from "../../utils/i18n";
import { SettingsHandlerContext } from "./types";

/**
 * /settings weeklycharts [channel] [country] [off] — the opt-in weekly Top 50
 * post (services/weeklyCharts.ts). A channel subscribes (country: the one
 * given, else the one already set, else the server's language's market, else
 * Global); a country alone changes it; off unsubscribes; nothing shows the
 * current state. Gated like every /settings subcommand (Manage Server, the
 * admin role, or the server's "settings" rule).
 */
export async function handleWeeklyCharts({ interaction, guildId }: SettingsHandlerContext) {
  const say = (content: string) => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  if (!DatabaseService.getInstance().isReady()) return say(`⚠️ ${i18n.__("collections.error")}`);
  const command = mention("settings", "weeklycharts");

  if (interaction.options.getBoolean("off")) {
    await clearWeeklyCharts(guildId);
    return say(`🔕 ${i18n.__("weekly.off")}`);
  }

  const current = await getWeeklyCharts(guildId);
  const typed = interaction.options.getString("country")?.trim();
  const market = typed ? resolveMarket(typed, interaction.locale) : null;
  if (typed && !market) return say(`🌍 ${i18n.__mf("charts.unknownCountry", { country: safeText(typed, 60) })}`);

  const channel = interaction.options.getChannel("channel");
  const channelId = channel?.id ?? current?.channelId;
  if (!channelId) return say(`📅 ${i18n.__mf("weekly.notSubscribed", { command })}`);
  const where = `<#${channelId}>`;

  if (!channel && !market) {
    const shown = marketByCode(current!.country) ?? defaultMarket();
    return say(`📅 ${i18n.__mf("weekly.status", { country: marketLabel(shown, interaction.locale), channel: where, command })}`);
  }
  if (channel && interaction.guild && !canPostWeekly(channel as Parameters<typeof canPostWeekly>[0], interaction.guild)) {
    return say(`⚠️ ${i18n.__mf("weekly.cantPost", { channel: where })}`);
  }

  const chosen = market ?? (current ? marketByCode(current.country) : null) ?? defaultMarket(interaction.guildLocale);
  await setWeeklyCharts(guildId, { channelId, country: chosen.code, userId: interaction.user.id });
  return say(`📅 ${i18n.__mf("weekly.subscribed", { country: marketLabel(chosen, interaction.locale), channel: where })}`);
}
