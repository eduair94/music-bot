import type { IBotEventRecord } from "@/lib/models/BotEvent";
import type { GuildEventRow } from "@/types/admin";

/** "stopped after 1:35 (emptyChannel)" for a song the queue cut short. */
function stopNote(e: IBotEventRecord): string {
  if (e.event !== "stop") return "";
  const secs = Math.round((e.playedMs ?? 0) / 1000);
  const played = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
  return ` — stopped after ${played}${e.reason ? ` (${e.reason})` : ""}`;
}

/**
 * How a command ended when it did not simply run: " — <error>" for a failure,
 * " — refused (notInVoice)" when the bot answered but turned it down.
 */
function commandNote(e: IBotEventRecord): string {
  if (!e.ok) return ` — ${e.error || "failed"}`;
  return e.refused ? ` — refused (${e.refused})` : "";
}

/** What happened to the server: join/leave, quick setup, tips. */
function guildLabel(e: IBotEventRecord): string {
  switch (e.event) {
    case "tip_shown":
    case "tip_followed":
      return `Tip ${e.event === "tip_shown" ? "shown" : "followed"}: ${e.feature || "?"}`;
    case "setup_applied":
      return `Quick setup applied${e.preset ? ` (${e.preset})` : ""}`;
    case "setup_undone":
      return `Quick setup undone${e.preset ? ` (${e.preset})` : ""}`;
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
        summary: `${e.title || "?"} · ${e.source || "?"}${e.error ? " — " + e.error : ""}${stopNote(e)}`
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
        summary: `Guess the song started from ${e.source || "?"} · ${e.rounds ?? "?"} rounds of ${e.genre || "?"}`
      };
    default:
      return { ts, kind: `error:${e.scope}`, ok: false, summary: e.message || "Error" };
  }
}
