import type { IBotEventRecord } from "@/lib/models/BotEvent";
import type { GuildEventRow } from "@/types/admin";
import { fmtMs } from "../dash/format";

/**
 * How long a song played when it was cut short: " — stopped after 1:35
 * (emptyChannel)" when the queue went away (the reason is left out when
 * someone simply stopped it), " — skipped after 0:35" for a
 * skip, " (after 1:35)" behind the error of a song that failed. Nothing for
 * a skip or failure without a time: older events, a song that never started.
 */
function cutNote(e: IBotEventRecord): string {
  if (e.event === "stop") return ` — stopped after ${fmtMs(e.playedMs ?? 0)}${e.reason && e.reason !== "stopped" ? ` (${e.reason})` : ""}`;
  if (e.event === "skip" && e.playedMs != null) return ` — skipped after ${fmtMs(e.playedMs)}`;
  if (e.event === "error" && e.playedMs != null) return ` (after ${fmtMs(e.playedMs)})`;
  return "";
}

/**
 * How a command ended when it did not simply run: " — <error>" for a failure,
 * " — refused (notInVoice)" when the bot answered but turned it down.
 */
function commandNote(e: IBotEventRecord): string {
  if (!e.ok) return ` — ${e.error || "failed"}`;
  return e.refused ? ` — refused (${e.refused})` : "";
}

/** Where a guess-the-song game was started, in the words people typed or pressed (the bot's GameSource). */
const GAME_SOURCES: Record<string, string> = {
  command: "/guess start",
  panel: "the player panel",
  again: "Play again",
  stop: "Stop the music and start the game",
  weekly: "the weekly Top 50 post"
};

/** Where a one-tap feedback question was asked (the bot's FeedbackBotEvent source). */
const FEEDBACK_SOURCES: Record<string, string> = {
  session: "the ended player",
  checkin: "the day-3 check-in"
};

/** "Feedback asked on the ended player", "Feedback 👎 (sound) on the day-3 check-in", "Suggestion on …". */
function feedbackLabel(e: IBotEventRecord): string {
  const where = FEEDBACK_SOURCES[e.source ?? ""] ?? (e.source || "?");
  if (e.event === "asked") return `Feedback asked on ${where}`;
  if (e.reason === "suggestion") return `Suggestion on ${where}`;
  const rating = e.rating === "up" ? "👍" : e.rating === "down" ? "👎" : "?";
  return `Feedback ${rating}${e.reason ? ` (${e.reason})` : ""} on ${where}`;
}

/** Where somebody opened their Pass (the bot's PassSource). */
const PASS_SOURCES: Record<string, string> = {
  command: "/pass",
  panel: "the player card",
  card: "the ended player",
  post: "a badge post",
  sheet: "somebody's badges"
};

/** "Pass opened from the player card", "Pass tab looked at: badges", "Card skin put on: neon"… */
function passLabel(e: IBotEventRecord): string {
  switch (e.event) {
    case "open":
      return `Pass opened from ${PASS_SOURCES[e.source ?? ""] ?? (e.source || "an older button")}`;
    case "tab":
      return `Pass tab looked at: ${e.source || "?"}`;
    case "skin":
      return `Card skin put on: ${e.source || "?"}`;
    case "show":
      return "Badges shown to the channel";
    default:
      return "Badge post sent";
  }
}

/** Why the bot left its voice channel without a command (services/voiceLoss in the bot). */
const VOICE_LOSS: Record<string, string> = {
  member: "a member disconnected it",
  channelDeleted: "the channel was deleted",
  connectionLost: "the voice connection failed",
  removed: "removed from the server"
};

/** What happened to the server: join/leave, quick setup, tips, a lost voice channel. */
function guildLabel(e: IBotEventRecord): string {
  switch (e.event) {
    case "tip_shown":
    case "tip_followed":
      return `Tip ${e.event === "tip_shown" ? "shown" : "followed"}: ${e.feature || "?"}`;
    case "setup_applied":
      return `Quick setup applied${e.preset ? ` (${e.preset})` : ""}`;
    case "setup_undone":
      return `Quick setup undone${e.preset ? ` (${e.preset})` : ""}`;
    case "voice_lost":
      return `Lost its voice channel: ${VOICE_LOSS[e.reason ?? ""] ?? (e.reason || "?")}`;
    case "voice_slow":
      return `Slow voice connection (stuck ${e.stuck || "?"}, ${e.resends ? `${e.resends} resent, ` : ""}${e.rejoins ?? 0} rejoin${e.rejoins === 1 ? "" : "s"}): ${
        typeof e.readyMs === "number" ? `ready after ${Math.round(e.readyMs / 1000)} s` : "never ready"
      }`;
    default:
      return `${e.event === "join" ? "Bot joined" : "Bot left"} (${e.memberCount ?? "?"} members)`;
  }
}

/** One row of the admin guild timeline. */
export function summarize(e: IBotEventRecord): GuildEventRow {
  const ts = new Date(e.ts).toISOString();
  switch (e.kind) {
    case "command":
      return {
        ts,
        kind: "command",
        ok: e.ok,
        summary: `/${e.command}${e.subcommand ? " " + e.subcommand : ""}${commandNote(e)}`
      };
    case "track":
      return {
        ts,
        kind: `track:${e.event}`,
        ok: e.event !== "error",
        summary: `${e.title || "?"} · ${e.source || "?"}${e.error ? " — " + e.error : ""}${cutNote(e)}`
      };
    case "guild":
      return {
        ts,
        kind: `guild:${e.event}`,
        summary: guildLabel(e)
      };
    case "game":
      return {
        ts,
        kind: "game:start",
        ok: true,
        summary: `Guess the song started from ${GAME_SOURCES[e.source ?? ""] ?? (e.source || "?")} · ${e.rounds ?? "?"} rounds of ${e.genre || "?"}`
      };
    case "feedback":
      return { ts, kind: `feedback:${e.event}`, summary: feedbackLabel(e) };
    case "pass":
      return { ts, kind: `pass:${e.event}`, summary: passLabel(e) };
    default:
      return { ts, kind: `error:${e.scope}`, ok: false, summary: e.message || "Error" };
  }
}
