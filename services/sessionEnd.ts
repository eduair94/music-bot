import { randomBytes } from "crypto";
import {
  type ButtonInteraction,
  ButtonBuilder,
  ButtonStyle,
  type ContainerBuilder,
  GuildMember,
  MessageFlags,
  type ModalSubmitInteraction,
  SeparatorSpacingSize
} from "discord.js";
import type { FeedbackTrack } from "../shared/growth";
import { getRedis } from "../shared/services/redis";
import { mention } from "../structs/commandRegistry";
import { registerComponentHandler } from "../structs/componentRouter";
import { safeText } from "../utils/format";
import { localeForGuild } from "../utils/guildLocale";
import { i18n, runWithLocale } from "../utils/i18n";
import { isLinked } from "../utils/instance";
import { serverRuleMessage } from "../utils/serverRules";
import { DatabaseService } from "./database";
import { answerQuickFeedback, buildReasonModal, readReasonModal } from "./feedback/quick";
import { checkinRecentKey, SESSION_ASK_COOLDOWN_S, sessionAskKey, withTimeout } from "./growth/logic";
import type { SessionSummary, SessionTrack } from "./session/log";
import { canManageServerPlaylists, freeServerPlaylistName, saveServerPlaylist } from "./serverPlaylists";
import { TelemetryService } from "./telemetry";
import { feedbackEvent } from "./telemetry/events";

/**
 * What the frozen player card offers when a session ends (the queue ran
 * out, or someone stopped the music: services/playerPanel.ts `end`).
 *
 * - "How did it sound?" 👍 / 👎: at most once per server every 7 days across
 *   every Bypass instance (Redis NX key), only after a song played 30 s or
 *   more, never on a private (linked) bot, nor on the day the server got its
 *   day-3 check-in. 👎 opens the what-went-wrong modal. Answers go to
 *   `feedbacks` (services/feedback/quick.ts).
 * - 💾 Save as server playlist: when 3+ songs played; saves the songs that
 *   played (the session's history, not what is left in the queue) under an
 *   automatic name, by the rules of /playlists save.
 *
 * The session (its songs and last song) is kept in Redis for a day under a
 * random id the buttons carry, so they work after a restart.
 */

export const SESSION_ASK_MIN_LISTEN_MS = 30_000;
export { SESSION_ASK_COOLDOWN_S, sessionAskKey };
export const SESSION_SAVE_MIN_TRACKS = 3;
const RECORD_TTL_S = 86_400;
const REDIS_TIMEOUT_MS = 1200;
const EPHEMERAL = MessageFlags.Ephemeral;
const NO_PINGS = { parse: [] as [] };

const recordKey = (id: string) => `session:ended:${id}`;
/** Holds the name the session was saved under, so a second tap does not save a copy. */
const savedKey = (id: string) => `session:saved:${id}`;

export interface SessionOffer {
  /** Names the stored session in the buttons' custom ids. */
  id: string;
  ask: boolean;
  save: boolean;
}

/** The session as the buttons find it in Redis. */
interface StoredSession {
  guildId: string;
  endedAt: number;
  tracks: SessionTrack[];
  last: SessionTrack | null;
}

/** What a finished session may be offered, before the weekly ask slot is checked. Pure. */
export function sessionOffers(session: SessionSummary | null, linked: boolean): { ask: boolean; save: boolean } {
  if (!session) return { ask: false, save: false };
  return {
    ask: !linked && session.longestMs >= SESSION_ASK_MIN_LISTEN_MS,
    save: session.tracks.length >= SESSION_SAVE_MIN_TRACKS
  };
}

const redisCall = <T>(call: () => Promise<T>, fallback: T) =>
  withTimeout(Promise.resolve().then(call), REDIS_TIMEOUT_MS, fallback);

/**
 * The ended card's offer for this session: claims the server's weekly ask
 * (when it may ask) and keeps the session for the buttons. Null when there
 * is nothing to offer. Call only once the card is there to be edited, and
 * give the ask back (releaseSessionOffer) if the edit fails. Never throws.
 */
export async function prepareSessionOffer(guildId: string, session: SessionSummary | null, linked = isLinked): Promise<SessionOffer | null> {
  const wanted = sessionOffers(session, linked);
  if (!session || (!wanted.ask && !wanted.save)) return null;
  const id = randomBytes(6).toString("base64url");
  const redis = getRedis();
  const ask = wanted.ask && (await claimAsk(guildId, id));
  if (!ask && !wanted.save) return null;
  const stored: StoredSession = { guildId, endedAt: Date.now(), tracks: session.tracks, last: session.last };
  const kept = (await redisCall(() => redis.set(recordKey(id), JSON.stringify(stored), "EX", RECORD_TTL_S), null)) === "OK";
  // Without the stored songs there is nothing to save; a 👍/👎 still works (without the song).
  const save = wanted.save && kept;
  return ask || save ? { id, ask, save } : null;
}

/** Takes the server's weekly ask, unless the day-3 check-in asked today. */
async function claimAsk(guildId: string, id: string): Promise<boolean> {
  const redis = getRedis();
  if (await redisCall(() => redis.exists(checkinRecentKey(guildId)), 0)) return false;
  return (await redisCall(() => redis.set(sessionAskKey(guildId), id, "EX", SESSION_ASK_COOLDOWN_S, "NX"), null)) === "OK";
}

/** The card offering it could not be shown: free the server's weekly ask for the next session. */
export async function releaseSessionOffer(guildId: string, offer: SessionOffer): Promise<void> {
  if (offer.ask) await redisCall(() => getRedis().del(sessionAskKey(guildId)), 0);
}

/** The ended card asked: count it for the weekly report. */
export function recordSessionAsk(guildId: string): void {
  TelemetryService.getInstance().record(feedbackEvent({ guildId, source: "session", event: "asked" }));
}

/** Adds the offer to the ended card: the question and its 👍 / 👎, and/or 💾 Save as server playlist. */
export function addSessionActions(container: ContainerBuilder, offer: SessionOffer): ContainerBuilder {
  const buttons: ButtonBuilder[] = [];
  if (offer.ask) {
    buttons.push(
      new ButtonBuilder().setCustomId(`session:up:${offer.id}`).setEmoji("👍").setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`session:down:${offer.id}`).setEmoji("👎").setStyle(ButtonStyle.Secondary)
    );
  }
  if (offer.save) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(`session:save:${offer.id}`)
        .setEmoji("💾")
        .setLabel(i18n.__("sessionFeedback.saveButton"))
        .setStyle(ButtonStyle.Secondary)
    );
  }
  if (!buttons.length) return container;
  container.addSeparatorComponents((s) => s.setDivider(true).setSpacing(SeparatorSpacingSize.Small));
  if (offer.ask) container.addTextDisplayComponents((t) => t.setContent(`**${i18n.__("sessionFeedback.question")}**`));
  return container.addActionRowComponents((row) => row.setComponents(buttons));
}

async function loadSession(id: string): Promise<StoredSession | null> {
  if (!/^[\w-]{1,32}$/.test(id)) return null;
  const raw = await redisCall(() => getRedis().get(recordKey(id)), null);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredSession;
  } catch {
    return null;
  }
}

function lastTrack(session: StoredSession | null): FeedbackTrack | null {
  const last = session?.last;
  return last ? { title: last.title, author: last.author, url: last.url } : null;
}

/** "Dec 15" in the server's language. */
function sessionDate(endedAt: number, locale: string): string {
  const options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", timeZone: "UTC" };
  try {
    return new Intl.DateTimeFormat(locale.replace("_", "-"), options).format(new Date(endedAt));
  } catch {
    return new Intl.DateTimeFormat("en", options).format(new Date(endedAt));
  }
}

/**
 * 💾 Save as server playlist: the songs the session played, under "Session
 * <date>" (a free name, never over an existing playlist). Same rules as
 * /playlists save: the server's rules for /playlists, then DJs and admins.
 * Answered privately at once (the checks and the save take several round
 * trips); a session is saved once, and a second tap names that playlist.
 */
async function saveSession(interaction: ButtonInteraction<"cached">, id: string): Promise<unknown> {
  const deferred = await interaction.deferReply({ flags: EPHEMERAL }).then(
    () => true,
    () => false
  );
  if (!deferred) return;
  const say = (content: string) => interaction.editReply({ content, allowedMentions: NO_PINGS }).catch(() => undefined);
  const refused = await serverRuleMessage(interaction, "playlists");
  if (refused) return say(refused);
  if (!DatabaseService.getInstance().isReady()) return say(`⚠️ ${i18n.__("collections.error")}`);
  if (!(await canManageServerPlaylists(interaction.member as GuildMember))) return say(`🔒 ${i18n.__("playlists.needDj")}`);

  const session = await loadSession(id);
  if (!session?.tracks?.length || session.guildId !== interaction.guildId) {
    return say(`📭 ${i18n.__mf("sessionFeedback.saveGone", { command: mention("playlists", "save") })}`);
  }
  try {
    // The playlist belongs to the server: named in the server's language.
    const locale = await localeForGuild(interaction.guild);
    const base = runWithLocale(locale, () => i18n.__mf("sessionFeedback.playlistName", { date: sessionDate(session.endedAt, locale) }));
    const name = await freeServerPlaylistName(interaction.guildId, base);
    // Claimed before saving: two taps at once save one playlist. Redis down: save anyway.
    const claimed = await redisCall(() => getRedis().set(savedKey(id), name, "EX", RECORD_TTL_S, "NX"), "OK");
    if (claimed !== "OK") {
      const earlier = (await redisCall(() => getRedis().get(savedKey(id)), null)) || name;
      return say(`💾 ${i18n.__mf("sessionFeedback.alreadySaved", { name: safeText(earlier, 100), command: mention("playlists", "play") })}`);
    }
    const saved = await saveServerPlaylist(interaction.guild, interaction.user, name, session.tracks).catch((error) => {
      void forgetSave(id);
      throw error;
    });
    if (!saved.ok) {
      void forgetSave(id);
      return say(i18n.__("playlists.limitReached"));
    }
    return say(
      `💾 ${i18n.__mf("sessionFeedback.saved", { count: saved.count, name: safeText(saved.name, 100), command: mention("playlists", "play") })}`
    );
  } catch (error) {
    console.error("[session] Save as server playlist failed:", (error as Error)?.message ?? error);
    return say(`⚠️ ${i18n.__("collections.error")}`);
  }
}

/** The save did not happen: the session may be saved again. */
const forgetSave = (id: string) => redisCall(() => getRedis().del(savedKey(id)), 0);

registerComponentHandler("session", async (interaction, args) => {
  if (!interaction.inCachedGuild()) return;
  const [action, id = ""] = args;
  const scope = `session:${id}`;
  if (interaction.isModalSubmit()) {
    if (action !== "reason") return;
    return answerQuickFeedback(interaction as ModalSubmitInteraction, {
      source: "session",
      answer: readReasonModal(interaction as ModalSubmitInteraction),
      scope,
      track: loadSession(id).then(lastTrack)
    });
  }
  if (!interaction.isButton()) return;
  const button = interaction as ButtonInteraction<"cached">;
  switch (action) {
    case "up":
      return answerQuickFeedback(button, {
        source: "session",
        answer: { rating: "up" },
        scope,
        track: loadSession(id).then(lastTrack),
        thanks: i18n.__("sessionFeedback.thanksUp")
      });
    case "down":
      return button.showModal(buildReasonModal(`session:reason:${id}`, i18n.__("sessionFeedback.modalTitle")));
    case "save":
      return saveSession(button, id);
    default:
      return button.reply({ content: i18n.__("router.expired"), flags: EPHEMERAL });
  }
});
