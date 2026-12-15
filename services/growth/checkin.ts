import { ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags } from "discord.js";
import { mention } from "../../structs/commandRegistry";
import { registerComponentHandler } from "../../structs/componentRouter";
import { i18n } from "../../utils/i18n";
import { answerQuickFeedback, buildReasonModal, buildSuggestionModal, readReasonModal, readSuggestion } from "../feedback/quick";

/**
 * Day-3 check-in: one "Quick question: what would you add or change in
 * Bypass?" card for a server that added Bypass 2-4 days ago and played at
 * least once. Posted by the primary's hourly sweep (services/growth/activation.ts,
 * rules in logic.ts `checkinEligible`). 👍 / 👎 (what went wrong) / Suggest
 * something land in `feedbacks` with source "checkin"
 * (services/feedback/quick.ts); each member's answer counts once per server.
 */

export function buildCheckinCard(): ContainerBuilder {
  const text = [
    `### 💬 ${i18n.__("checkin.title")}`,
    i18n.__("checkin.body"),
    `-# ${i18n.__("checkin.hint")}`,
    `-# ${i18n.__mf("checkin.weeklyHint", { command: mention("settings", "weeklycharts") })}`
  ].join("\n");
  return new ContainerBuilder()
    .setAccentColor(0xf8aa2a)
    .addTextDisplayComponents((t) => t.setContent(text))
    .addActionRowComponents((row) =>
      row.setComponents(
        new ButtonBuilder().setCustomId("checkin:up").setEmoji("👍").setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId("checkin:down").setEmoji("👎").setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId("checkin:suggest").setEmoji("💡").setLabel(i18n.__("checkin.suggestButton")).setStyle(ButtonStyle.Primary)
      )
    );
}

registerComponentHandler("checkin", async (interaction, [action]) => {
  if (!interaction.inCachedGuild()) return;
  const scope = `checkin:${interaction.guildId}`;
  if (interaction.isModalSubmit()) {
    if (action === "reason") return answerQuickFeedback(interaction, { source: "checkin", answer: readReasonModal(interaction), scope });
    if (action === "idea") return answerQuickFeedback(interaction, { source: "checkin", answer: readSuggestion(interaction), scope });
    return;
  }
  if (!interaction.isButton()) return;
  switch (action) {
    case "up":
      return answerQuickFeedback(interaction, { source: "checkin", answer: { rating: "up" }, scope, thanks: i18n.__("checkin.thanksUp") });
    case "down":
      return interaction.showModal(buildReasonModal("checkin:reason", i18n.__("checkin.downModalTitle")));
    case "suggest":
      return interaction.showModal(buildSuggestionModal("checkin:idea"));
    default:
      return interaction.reply({ content: i18n.__("router.expired"), flags: MessageFlags.Ephemeral });
  }
});
