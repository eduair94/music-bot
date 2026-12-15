import { ButtonBuilder, ButtonStyle, ContainerBuilder } from "discord.js";
import { Feedback } from "../../models/Feedback";
import { forwardFeedback } from "../../shared/feedbackWebhook";
import type { FeedbackRecord } from "../../shared/growth";
import { SUPPORT_INVITE_URL } from "../../shared/links";
import { i18n } from "../../utils/i18n";
import { DatabaseService } from "../database";

/**
 * Where every piece of feedback the bot collects goes: Mongo `feedbacks`
 * (read by the owner console) and the staff channel webhook
 * (FEEDBACK_WEBHOOK_URL). Used by /feedback and by the one-tap answers
 * (services/feedback/quick.ts).
 */

async function store(record: FeedbackRecord): Promise<boolean> {
  if (!DatabaseService.getInstance().isConnected()) return false;
  try {
    await Feedback.create(record);
    return true;
  } catch (error) {
    console.error("[feedback] could not store:", (error as Error)?.message ?? error);
    return false;
  }
}

/**
 * Saves and forwards one piece of feedback. Mongo down still forwards; both
 * down leaves it in the logs. `forward: false` only stores it (a one-tap 👍:
 * counted, not worth a staff ping). Never throws.
 */
export async function submitFeedback(record: FeedbackRecord, options: { forward?: boolean } = {}): Promise<void> {
  const forward = options.forward !== false;
  const [stored, forwarded] = await Promise.all([store(record), forward ? forwardFeedback(record) : Promise.resolve(false)]);
  if (!stored && (!forward || !forwarded)) console.warn("[feedback] not stored or forwarded:", JSON.stringify(record));
}

/** "Thanks, we got it" with a link to the support server, for written feedback. */
export function buildFeedbackThanks(): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(0xf8aa2a)
    .addTextDisplayComponents((t) => t.setContent(`### ${i18n.__("feedback.thanksTitle")}`))
    .addTextDisplayComponents((t) => t.setContent(i18n.__("feedback.thanksBody")))
    .addActionRowComponents((row) =>
      row.setComponents(new ButtonBuilder().setLabel(i18n.__("feedback.supportButton")).setStyle(ButtonStyle.Link).setURL(SUPPORT_INVITE_URL))
    );
}
