import {
  type ButtonInteraction,
  ContainerBuilder,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  type ModalSubmitInteraction,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle
} from "discord.js";
import {
  FEEDBACK_MESSAGE_MAX,
  FEEDBACK_REASONS,
  type FeedbackKind,
  type FeedbackReason,
  type FeedbackRecord,
  type FeedbackTrack
} from "../../shared/growth";
import { getRedis } from "../../shared/services/redis";
import { i18n } from "../../utils/i18n";
import { withTimeout } from "../growth/logic";
import { TelemetryService } from "../telemetry";
import { feedbackEvent } from "../telemetry/events";
import { buildFeedbackThanks, submitFeedback } from "./submit";

/**
 * One-tap feedback: 👍 / 👎 (with a short "what went wrong?" modal) and a
 * free-text suggestion. Asked on the player card when a session ends
 * (services/sessionEnd.ts) and on the day-3 check-in card
 * (services/growth/checkin.ts). Answers go where /feedback's go
 * (services/feedback/submit.ts) and count as `feedback` bot events.
 */

export type QuickSource = "session" | "checkin";
export type QuickAnswer =
  | { rating: "up" }
  | { rating: "down"; reason: FeedbackReason; text?: string }
  | { suggestion: string };

/** `context` of the stored feedback: where it was asked. */
const CONTEXT: Record<QuickSource, string> = { session: "session end", checkin: "day-3 check-in" };
const TEXT_MIN = 3;
/** One answer of each kind per member and card; repeated taps are not new answers. */
const ANSWER_TTL_S = 7 * 86_400;
const REDIS_TIMEOUT_MS = 1200;

/** How an answer is filed among /feedback's kinds, so the console and digest count it. */
export function quickFeedbackKind(answer: QuickAnswer): FeedbackKind {
  if ("suggestion" in answer) return "idea";
  if (answer.rating === "up") return "praise";
  if (answer.reason === "feature") return "idea";
  if (answer.reason === "other") return "other";
  return "bug";
}

const clip = (text: string | undefined, max: number) => (text ? text.slice(0, max) : undefined);

function storedTrack(track: FeedbackTrack): FeedbackTrack {
  const out: FeedbackTrack = { title: track.title.slice(0, 200) };
  const author = clip(track.author, 120);
  const url = clip(track.url, 500);
  if (author) out.author = author;
  if (url) out.url = url;
  return out;
}

const isThumbsUp = (answer: QuickAnswer) => "rating" in answer && answer.rating === "up";

/** The `feedbacks` document for one answer. Pure. */
export function quickFeedbackRecord(p: {
  source: QuickSource;
  answer: QuickAnswer;
  user: { id: string; username: string };
  guildId?: string | null;
  locale?: string;
  track?: FeedbackTrack | null;
  now?: Date;
}): FeedbackRecord {
  const { answer } = p;
  const text = "suggestion" in answer ? answer.suggestion : answer.rating === "down" ? answer.text ?? "" : "";
  const record: FeedbackRecord = {
    kind: quickFeedbackKind(answer),
    source: p.source,
    message: text.trim().slice(0, FEEDBACK_MESSAGE_MAX),
    userId: p.user.id,
    userName: p.user.username,
    // A 👍 is counted, not read: it does not wait in the owner's unread list.
    status: isThumbsUp(answer) ? "read" : "new",
    createdAt: p.now ?? new Date()
  };
  if ("rating" in answer) record.rating = answer.rating;
  if ("reason" in answer) record.reason = answer.reason;
  if (p.guildId) record.guildId = p.guildId;
  if (p.locale) record.locale = p.locale;
  record.context = CONTEXT[p.source];
  if (p.track?.title) record.track = storedTrack(p.track);
  return record;
}

/** 👎: what went wrong (required pick) and what happened (optional text). */
export function buildReasonModal(customId: string, title: string): ModalBuilder {
  const reason = new StringSelectMenuBuilder()
    .setCustomId("reason")
    .setPlaceholder(i18n.__("sessionFeedback.reasonPlaceholder"))
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(FEEDBACK_REASONS.map((r) => ({ label: i18n.__(`sessionFeedback.reasons.${r}`), value: r })));
  const text = new TextInputBuilder()
    .setCustomId("text")
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(false)
    .setMaxLength(FEEDBACK_MESSAGE_MAX)
    .setPlaceholder(i18n.__("sessionFeedback.textPlaceholder"));
  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle(title)
    .addLabelComponents(
      new LabelBuilder().setLabel(i18n.__("sessionFeedback.reasonLabel")).setStringSelectMenuComponent(reason),
      new LabelBuilder()
        .setLabel(i18n.__("sessionFeedback.textLabel"))
        .setDescription(i18n.__("sessionFeedback.textDescription"))
        .setTextInputComponent(text)
    );
}

/** "Suggest something": one required text box. */
export function buildSuggestionModal(customId: string): ModalBuilder {
  const text = new TextInputBuilder()
    .setCustomId("text")
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMinLength(TEXT_MIN)
    .setMaxLength(FEEDBACK_MESSAGE_MAX)
    .setPlaceholder(i18n.__("checkin.suggestPlaceholder"));
  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle(i18n.__("checkin.suggestModalTitle"))
    .addLabelComponents(new LabelBuilder().setLabel(i18n.__("checkin.suggestLabel")).setTextInputComponent(text));
}

function optionalText(interaction: ModalSubmitInteraction): string {
  try {
    return interaction.fields.getTextInputValue("text") ?? "";
  } catch {
    return "";
  }
}

/** The 👎 modal's answer; "other" when the pick is missing (older clients). */
export function readReasonModal(interaction: ModalSubmitInteraction): { rating: "down"; reason: FeedbackReason; text: string } {
  let reason: FeedbackReason = "other";
  try {
    const value = interaction.fields.getStringSelectValues("reason")[0];
    if ((FEEDBACK_REASONS as readonly string[]).includes(value)) reason = value as FeedbackReason;
  } catch {
    /* other */
  }
  return { rating: "down", reason, text: optionalText(interaction) };
}

export function readSuggestion(interaction: ModalSubmitInteraction): { suggestion: string } {
  return { suggestion: optionalText(interaction) };
}

/**
 * Takes this member's answer slot for the card (`scope`): one rating (👍 or
 * 👎, not both) and, on the check-in, one suggestion. False when they already
 * gave it; true also when Redis can't say (an extra answer is better than a
 * lost one).
 */
async function claimAnswer(scope: string, userId: string, action: "rating" | "suggestion"): Promise<boolean> {
  const claimed = await withTimeout<"OK" | null | "unavailable">(
    Promise.resolve().then(() => getRedis().set(`feedback:answered:${scope}:${userId}:${action}`, "1", "EX", ANSWER_TTL_S, "NX")),
    REDIS_TIMEOUT_MS,
    "unavailable"
  );
  return claimed !== null;
}

const EPHEMERAL = MessageFlags.Ephemeral;

/**
 * Stores one answer to a one-tap card. Thanks the member privately first
 * (interactions must be answered within 3 s), then saves and forwards it and
 * records a `feedback` "answered" event. `scope` names the card, so each
 * member's answer counts once. Never throws.
 */
export async function answerQuickFeedback(
  interaction: ButtonInteraction | ModalSubmitInteraction,
  p: {
    source: QuickSource;
    answer: QuickAnswer;
    scope: string;
    /** The song it is about; may still be loading (read alongside the answer slot, within the 3 s). */
    track?: FeedbackTrack | null | Promise<FeedbackTrack | null>;
    thanks?: string;
  }
): Promise<void> {
  const { answer } = p;
  const action = "rating" in answer ? "rating" : "suggestion";
  const warn = (error: unknown) => console.warn("[feedback] could not reply:", (error as Error)?.message ?? error);
  const [claimed, track] = await Promise.all([claimAnswer(p.scope, interaction.user.id, action), Promise.resolve(p.track ?? null).catch(() => null)]);
  if (!claimed) {
    await interaction.reply({ content: `✅ ${i18n.__("sessionFeedback.already")}`, flags: EPHEMERAL }).catch(warn);
    return;
  }

  const thanks = p.thanks
    ? new ContainerBuilder().setAccentColor(0xf8aa2a).addTextDisplayComponents((t) => t.setContent(`💜 ${p.thanks}`))
    : buildFeedbackThanks();
  await interaction.reply({ components: [thanks], flags: EPHEMERAL | MessageFlags.IsComponentsV2 }).catch(warn);

  const guildId = interaction.guildId ?? "";
  if (guildId) {
    TelemetryService.getInstance().record(
      feedbackEvent({
        guildId,
        userId: interaction.user.id,
        source: p.source,
        event: "answered",
        ...("rating" in answer ? { rating: answer.rating } : {}),
        ...("reason" in answer ? { reason: answer.reason } : "suggestion" in answer ? { reason: "suggestion" } : {})
      })
    );
  }
  // Only what someone has to read goes to the staff channel: a 👎 or a suggestion.
  await submitFeedback(
    quickFeedbackRecord({ source: p.source, answer, user: interaction.user, guildId, locale: interaction.locale, track }),
    { forward: !isThumbsUp(answer) }
  );
}
