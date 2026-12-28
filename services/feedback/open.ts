import { ButtonBuilder, ButtonStyle } from "discord.js";
import PlayHistory from "../../models/PlayHistory";
import { type FeedbackKind, type FeedbackTrack } from "../../shared/growth";
import { i18n } from "../../utils/i18n";
import { DatabaseService } from "../database";
import { withTimeout } from "../growth/logic";

/**
 * "Report a problem" and "Suggest an idea" wherever people already are: the
 * ended player card, a song that failed, the Pass. The buttons open /feedback's
 * form with the kind already picked (`feedback:open:<kind>:<place>`,
 * commands/feedback.ts), and a problem carries the server's last song.
 */

export const FEEDBACK_PLACES = {
  card: "player card",
  failed: "song failed",
  pass: "/pass"
} as const;
export type FeedbackPlace = keyof typeof FEEDBACK_PLACES;

export function isFeedbackPlace(value: unknown): value is FeedbackPlace {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(FEEDBACK_PLACES, value);
}

export function reportButton(place: FeedbackPlace): ButtonBuilder {
  return new ButtonBuilder()
    .setCustomId(`feedback:open:bug:${place}`)
    .setEmoji("🛠️")
    .setLabel(i18n.__("feedback.reportButton"))
    .setStyle(ButtonStyle.Secondary);
}

export function ideaButton(place: FeedbackPlace): ButtonBuilder {
  return new ButtonBuilder()
    .setCustomId(`feedback:open:idea:${place}`)
    .setEmoji("💡")
    .setLabel(i18n.__("feedback.ideaButton"))
    .setStyle(ButtonStyle.Secondary);
}

/** The song a "couldn't play" note names (player.trackFailed prints it in bold): it may never have started. */
export function songOfFailedNote(content: string | undefined): FeedbackTrack | null {
  const title = content?.match(/\*\*(.+?)\*\*/)?.[1];
  return title ? { title } : null;
}

/** A problem is about what just played, not about yesterday's music. */
const RECENT_MS = 2 * 3_600_000;
const TIMEOUT_MS = 1_500;

/** The last song that started in the server lately, for a problem report. Null when unknown; never throws. */
export async function lastSongOf(guildId: string, kind: FeedbackKind, now = Date.now()): Promise<FeedbackTrack | null> {
  if (kind !== "bug" || !DatabaseService.getInstance().isConnected()) return null;
  const read = PlayHistory.findOne({ guildId, playedAt: { $gte: new Date(now - RECENT_MS) } })
    .sort({ playedAt: -1 })
    .select({ title: 1, author: 1, url: 1 })
    .lean<{ title: string; author: string; url: string }>()
    .exec()
    .catch(() => null);
  const row = await withTimeout(read, TIMEOUT_MS, null);
  return row ? { title: row.title.slice(0, 200), author: row.author.slice(0, 120), url: row.url.slice(0, 500) } : null;
}
