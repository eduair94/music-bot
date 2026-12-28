import {
  ChatInputCommandInteraction,
  CheckboxBuilder,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  ModalSubmitInteraction,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle
} from "discord.js";
import { FEEDBACK_PLACES, isFeedbackPlace, lastSongOf, songOfFailedNote } from "../services/feedback/open";
import { buildFeedbackThanks, submitFeedback } from "../services/feedback/submit";
import { FEEDBACK_MESSAGE_MAX, type FeedbackKind, type FeedbackRecord } from "../shared/growth";
import { registerComponentHandler } from "../structs/componentRouter";
import { i18n } from "../utils/i18n";

/**
 * /feedback — a modal (kind select, message, opt-in "can we quote this on the
 * website?" checkbox) that lands in Mongo `feedbacks` and in the staff channel
 * webhook (FEEDBACK_WEBHOOK_URL, services/feedback/submit.ts), next to the
 * site's and dashboard's feedback and the one-tap answers. Works anywhere, also user-installed.
 * The modal submit is answered by the persistent "feedback" component
 * handler below, so it survives restarts like every other component.
 */
const MODAL_ID = "feedback:submit";
const KINDS = ["idea", "bug", "praise", "other"] as const satisfies readonly FeedbackKind[];
const MESSAGE_MIN = 3;

const isKind = (value: unknown): value is (typeof KINDS)[number] => (KINDS as readonly unknown[]).includes(value);

/** `picked`: the kind already selected; `place`: the button it was opened from (services/feedback/open.ts). */
export function buildFeedbackModal(picked?: FeedbackKind, place?: string): ModalBuilder {
  const kind = new StringSelectMenuBuilder()
    .setCustomId("kind")
    .setPlaceholder(i18n.__("feedback.kindPlaceholder"))
    .setRequired(false)
    .setMinValues(0)
    .setMaxValues(1)
    .addOptions(
      KINDS.map((k) => ({
        label: i18n.__(`feedback.kinds.${k}`),
        description: i18n.__(`feedback.kindDescriptions.${k}`),
        value: k,
        default: k === picked
      }))
    );
  const message = new TextInputBuilder()
    .setCustomId("message")
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMinLength(MESSAGE_MIN)
    .setMaxLength(FEEDBACK_MESSAGE_MAX)
    .setPlaceholder(i18n.__("feedback.messagePlaceholder"));

  // Opt-in consent for the website's testimonials: unticked by default.
  const quote = new CheckboxBuilder().setCustomId("quote").setDefault(false);

  return new ModalBuilder()
    .setCustomId(place ? `${MODAL_ID}:${place}` : MODAL_ID)
    .setTitle(i18n.__("feedback.modalTitle"))
    .addLabelComponents(
      new LabelBuilder().setLabel(i18n.__("feedback.kindLabel")).setStringSelectMenuComponent(kind),
      new LabelBuilder()
        .setLabel(i18n.__("feedback.messageLabel"))
        .setDescription(i18n.__("feedback.messageDescription"))
        .setTextInputComponent(message),
      new LabelBuilder()
        .setLabel(i18n.__("feedback.quoteLabel"))
        .setDescription(i18n.__("feedback.quoteDescription"))
        .setCheckboxComponent(quote)
    );
}

/** The person ticked "can we quote this?"; false when the box is missing (older clients). */
function quoteAllowed(interaction: ModalSubmitInteraction): boolean {
  try {
    return interaction.fields.getCheckbox("quote") === true;
  } catch {
    return false;
  }
}

function selectedKind(interaction: ModalSubmitInteraction): FeedbackKind {
  try {
    const value = interaction.fields.getStringSelectValues("kind")[0];
    return isKind(value) ? value : "other";
  } catch {
    return "other";
  }
}

/** People who sent something a moment ago. The buttons are public, and each message reaches the staff channel. */
const justSent = new Set<string>();
const SENT_GAP_S = 20;

async function handleSubmit(interaction: ModalSubmitInteraction, place?: string): Promise<void> {
  const message = interaction.fields.getTextInputValue("message").trim().slice(0, FEEDBACK_MESSAGE_MAX);
  const record: FeedbackRecord = {
    kind: selectedKind(interaction),
    source: "bot",
    message,
    ...(quoteAllowed(interaction) ? { quoteOk: true } : {}),
    userId: interaction.user.id,
    userName: interaction.user.username,
    guildId: interaction.guildId ?? undefined,
    locale: interaction.locale,
    context: isFeedbackPlace(place) ? FEEDBACK_PLACES[place] : "/feedback",
    status: "new",
    createdAt: new Date()
  };

  justSent.add(record.userId!);
  setTimeout(() => justSent.delete(record.userId!), SENT_GAP_S * 1000).unref();

  // Thank first (modal submits must be answered within 3 s), then save.
  await interaction
    .reply({ components: [buildFeedbackThanks()], flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2 })
    .catch((error) => console.warn("[feedback] could not reply:", (error as Error)?.message ?? error));
  const failed = place === "failed" ? songOfFailedNote(interaction.message?.content) : null;
  const track = failed ?? (interaction.guildId ? await lastSongOf(interaction.guildId, record.kind) : null);
  await submitFeedback(track ? { ...record, track } : record);
}

registerComponentHandler("feedback", async (interaction, args) => {
  if (args[0] === "submit" && interaction.isModalSubmit()) return handleSubmit(interaction, args[1]);
  if (args[0] === "open" && interaction.isButton() && isKind(args[1])) {
    if (justSent.has(interaction.user.id)) {
      return interaction.reply({ content: `⏳ ${i18n.__mf("router.cooldown", { name: "feedback", time: String(SENT_GAP_S) })}`, flags: MessageFlags.Ephemeral });
    }
    return interaction.showModal(buildFeedbackModal(args[1], isFeedbackPlace(args[2]) ? args[2] : undefined));
  }
});

export default {
  data: new SlashCommandBuilder().setName("feedback").setDescription(i18n.__("feedback.description")),
  category: "other",
  cooldown: SENT_GAP_S,
  userInstallable: true,
  execute(interaction: ChatInputCommandInteraction) {
    return interaction.showModal(buildFeedbackModal());
  }
};
