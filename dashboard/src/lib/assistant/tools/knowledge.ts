/**
 * Knowledge tools: answers that need no account and change nothing.
 *
 * `search_commands` looks up the real command catalogue; `get_bot_status`
 * reads the same public numbers the home page and /status show.
 */

import { CHANGELOG, type ChangelogEntry } from "../../../../../shared/changelog";
import { uptimeLabel } from "../../public-stats-shape";
import { searchCommands } from "../knowledge";
import type { AssistantTool } from "./types";

const MAX_QUERY_CHARS = 100;
const MAX_HITS = 8;

const versionParts = (version: string): number[] => version.split(".").map((part) => Number.parseInt(part, 10) || 0);

function compareVersions(a: string, b: string): number {
  const x = versionParts(a);
  const y = versionParts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const diff = (x[i] ?? 0) - (y[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * The newest release: the highest version, so it does not matter whether the
 * list is kept oldest first (as `shared/changelog.ts` is) or newest first.
 * Throws on an empty list, which cannot happen with the real changelog.
 */
export function latestRelease(entries: readonly ChangelogEntry[] = CHANGELOG): ChangelogEntry {
  return entries.reduce((best, entry) => (compareVersions(entry.version, best.version) > 0 ? entry : best));
}

export const searchCommandsTool: AssistantTool<{ query: string }> = {
  name: "search_commands",
  kind: "knowledge",
  auth: "anyone",
  label: "Searching commands",
  description:
    'Search Bypass\'s command catalogue by name or keyword (for example "skip", "loop", "volume", "lyrics"). ' +
    "Returns up to 8 commands with their usage, description, whether they need premium and the manual page when one exists. " +
    "Use it before stating a command's exact name or options.",
  inputSchema: {
    type: "object",
    properties: {
      query: { type: "string", description: "A command name or what the visitor wants to do, 1 to 100 characters." },
    },
    required: ["query"],
    additionalProperties: false,
  },
  parse(input) {
    const query = (input as { query?: unknown } | null)?.query;
    if (typeof query !== "string") return { ok: false, error: "query must be a string" };
    const trimmed = query.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_QUERY_CHARS) return { ok: false, error: `query must be 1 to ${MAX_QUERY_CHARS} characters` };
    return { ok: true, value: { query: trimmed } };
  },
  async execute({ query }) {
    const commands = searchCommands(query, MAX_HITS);
    if (commands.length === 0) {
      return { ok: true, summary: `No command matches "${query}". Try other words, or point the visitor to /commands.`, data: { commands } };
    }
    const names = commands.map((c) => c.name).join(", ");
    return { ok: true, summary: `${commands.length} matching ${commands.length === 1 ? "command" : "commands"}: ${names}.`, data: { commands } };
  },
};

export const getBotStatusTool: AssistantTool<Record<string, never>> = {
  name: "get_bot_status",
  kind: "knowledge",
  auth: "anyone",
  label: "Checking status",
  description:
    "Live numbers for Bypass: how many servers it is in, how many voice channels it is playing in right now, how many players are online, " +
    "the main player's uptime and the latest release version and date. Use it when asked whether the bot is up or how big it is.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  parse: () => ({ ok: true, value: {} }),
  async execute(_input, _ctx, deps) {
    const stats = await deps.publicStats();
    if (!stats) return { ok: false, error: "failed", summary: "Live status is unavailable right now." };
    const primary = stats.players.find((p) => p.instance === 1);
    // A stale or offline primary has no uptime worth stating, whatever its last start time says.
    const uptime = primary?.state === "online" && primary.startedAt ? uptimeLabel(primary.startedAt, Date.now()) : null;
    const release = latestRelease();
    const playersTotal = stats.players.length;
    // `playingNow` counts voice channels with music, the "Voice channels live" figure on / and /status.
    const parts = [
      `Bypass is in ${stats.servers} servers with ${stats.playingNow} ${stats.playingNow === 1 ? "voice channel" : "voice channels"} live now.`,
      `${stats.online} of ${playersTotal} players are online${uptime ? ` (the main player has been up ${uptime})` : ""}.`,
      `Latest release: ${release.version} (${release.date}).`,
    ];
    return {
      ok: true,
      summary: parts.join(" "),
      data: {
        servers: stats.servers,
        voiceChannelsLive: stats.playingNow,
        playersOnline: stats.online,
        playersTotal,
        uptime,
        version: release.version,
        date: release.date,
      },
    };
  },
};
