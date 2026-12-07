/**
 * Weekly report: bot-side data as one JSON document on stdout.
 *
 * Runs INSIDE the bot container (it uses the compiled dist/ and the
 * container's MONGODB_URI / REDIS_URL), fed over stdin by the runner:
 *   ssh root@box83 'docker exec -i music-bot node -' < scripts/weekly-report/collect-bot.js
 *
 * Window: the last 7 full UTC days, plus the 7 before for comparison.
 * Privacy: no user ids, usernames or message contents leave the container;
 * server names only for servers that joined or left in the window.
 */
/* eslint-disable */
const path = require("path");
const mongoose = require("mongoose");
const dist = (p) => require(path.join(process.cwd(), "dist", p));

const DAY = 86_400_000;
/** How far back the play history goes (models/PlayHistory.ts keeps 30 days). */
const HISTORY_DAYS = 30;

/**
 * Servers that came back. `rows` is one per server with the UTC days
 * ("2026-12-01") on which someone asked it for a song, over the whole play
 * history; `start` opens the week reported, `prevStart` the one before.
 * `firstSeen` = played this week and on no earlier day the history still holds.
 */
function returningServers(rows, start, prevStart) {
  const day = (date) => date.toISOString().slice(0, 10);
  const from = day(start);
  const prevFrom = day(prevStart);
  const out = { playedThisWeek: 0, playedLastWeek: 0, cameBack: 0, firstSeen: 0, daysPlayed: { "1": 0, "2": 0, "3+": 0 } };
  for (const row of rows) {
    const thisWeek = row.days.filter((d) => d >= from).length;
    const lastWeek = row.days.some((d) => d >= prevFrom && d < from);
    if (lastWeek) out.playedLastWeek++;
    if (!thisWeek) continue;
    out.playedThisWeek++;
    if (lastWeek) out.cameBack++;
    if (thisWeek === row.days.length) out.firstSeen++;
    out.daysPlayed[thisWeek >= 3 ? "3+" : String(thisWeek)]++;
  }
  return out;
}

/**
 * Commands the bot answered but did nothing for ("notInVoice",
 * "premium:stay_24_7"), the most frequent first. `rows` is one per command
 * and reason, with the server of every refusal.
 */
function refusedCommands(rows) {
  return rows
    .map((row) => ({ command: row._id.command || "unknown", refused: row._id.refused, n: row.n, servers: new Set(row.guilds).size }))
    .sort((a, b) => b.n - a.n || a.command.localeCompare(b.command) || a.refused.localeCompare(b.refused));
}

/**
 * Guess-the-song starts by where they came from (`command` = /guess start,
 * `panel` / `again` / `stop` = the buttons, which no command row counts).
 * `rows` is one per source, with the server of every start.
 */
function gameStarts(rows) {
  const servers = new Set();
  const out = { total: 0, servers: 0, bySource: {} };
  for (const row of rows) {
    out.total += row.n;
    out.bySource[row._id || "unknown"] = row.n;
    row.guilds.forEach((guild) => servers.add(guild));
  }
  out.servers = servers.size;
  return out;
}

async function main() {
  const now = new Date();
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const start = new Date(end.getTime() - 7 * DAY);
  const prevStart = new Date(start.getTime() - 7 * DAY);
  const out = { generatedAt: now.toISOString(), window: { from: start.toISOString(), to: end.toISOString() }, errors: [] };

  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10_000 });
  const db = mongoose.connection.db;

  // Same numbers as the Monday Discord digest (funnel, usage, feedback, NPS).
  try {
    const digest = dist("services/growth/digest");
    const input = await digest.collectDigestInput(now);
    const stats = digest.digestStats(input);
    out.digest = {
      current: stats.current,
      previous: stats.previous,
      nps: stats.nps,
      npsResponses: stats.npsResponses,
      installedNow: stats.installedNow,
      usage: input.usage || null,
      lookAt: digest.lookAtNotes(stats),
      latestFeedback: (stats.latestFeedback || []).map((f) => ({ kind: f.kind, source: f.source, score: f.score, message: String(f.message || "").slice(0, 300) }))
    };
  } catch (e) {
    out.errors.push("digest: " + e.message);
  }

  const range = (from, to) => ({ $gte: from, $lt: to });

  // Daily snapshots (servers, members, actives, plays) for the trend line.
  try {
    out.snapshots = await db.collection("metricssnapshots")
      .find({}, { projection: { _id: 0, __v: 0, capturedAt: 0 } })
      .sort({ date: -1 }).limit(28).toArray();
  } catch (e) { out.errors.push("snapshots: " + e.message); }

  // Plays: count, autoplay share, sources, servers that played.
  try {
    const ph = db.collection("playhistory");
    const playsBy = async (from, to) => {
      const rows = await ph.aggregate([
        { $match: { playedAt: range(from, to) } },
        { $group: { _id: { source: "$source", autoplay: "$autoplay" }, n: { $sum: 1 }, guilds: { $addToSet: "$guildId" } } }
      ]).toArray();
      const guilds = new Set(); let total = 0, autoplay = 0; const sources = {};
      for (const r of rows) {
        total += r.n; if (r._id.autoplay) autoplay += r.n;
        sources[r._id.source || "unknown"] = (sources[r._id.source || "unknown"] || 0) + r.n;
        r.guilds.forEach((g) => guilds.add(g));
      }
      return { total, autoplay, guildsPlaying: guilds.size, sources };
    };
    out.plays = { current: await playsBy(start, end), previous: await playsBy(prevStart, start) };
    out.plays.historyRows = await ph.estimatedDocumentCount();
  } catch (e) { out.errors.push("plays: " + e.message); }

  // Servers that came back: a server counts on each UTC day someone asked it
  // for a song (autoplay carrying on alone is nobody coming back).
  try {
    const rows = await db.collection("playhistory").aggregate([
      { $match: { playedAt: range(new Date(end.getTime() - HISTORY_DAYS * DAY), end), autoplay: { $ne: true } } },
      { $group: { _id: "$guildId", days: { $addToSet: { $dateToString: { format: "%Y-%m-%d", date: "$playedAt" } } } } }
    ]).toArray();
    out.returning = returningServers(rows, start, prevStart);
  } catch (e) { out.errors.push("returning: " + e.message); }

  // Telemetry events: commands (usage + failures), errors, joins/leaves.
  try {
    const ev = db.collection("botevents");
    const byKind = await ev.aggregate([
      { $match: { ts: range(start, end) } },
      { $group: { _id: "$kind", n: { $sum: 1 } } }
    ]).toArray();
    out.events = { byKind: Object.fromEntries(byKind.map((r) => [r._id, r.n])) };
    out.events.commands = await ev.aggregate([
      { $match: { kind: "command", ts: range(start, end) } },
      { $group: { _id: "$command", uses: { $sum: 1 }, failed: { $sum: { $cond: [{ $eq: ["$ok", false] }, 1, 0] } }, avgMs: { $avg: "$durationMs" } } },
      { $sort: { uses: -1 } }, { $limit: 25 }
    ]).toArray();
    out.events.refused = refusedCommands(await ev.aggregate([
      { $match: { kind: "command", refused: { $type: "string" }, ts: range(start, end) } },
      { $group: { _id: { command: "$command", refused: "$refused" }, n: { $sum: 1 }, guilds: { $addToSet: "$guildId" } } }
    ]).toArray());
    const startsBy = async (from, to) => gameStarts(await ev.aggregate([
      { $match: { kind: "game", event: "start", ts: range(from, to) } },
      { $group: { _id: "$source", n: { $sum: 1 }, guilds: { $addToSet: "$guildId" } } }
    ]).toArray());
    out.events.games = { current: await startsBy(start, end), previous: await startsBy(prevStart, start) };
    out.events.topErrors = await ev.aggregate([
      { $match: { kind: "error", ts: range(start, end) } },
      { $group: { _id: { $substrCP: [{ $ifNull: ["$error", { $ifNull: ["$name", { $ifNull: ["$event", "unknown"] }] }] }, 0, 160] }, n: { $sum: 1 }, last: { $max: "$ts" } } },
      { $sort: { n: -1 } }, { $limit: 10 }
    ]).toArray();
    out.events.guildChanges = await ev.find(
      { kind: "guild", ts: range(start, end) },
      { projection: { _id: 0, ts: 1, event: 1, name: 1, memberCount: 1 } }
    ).sort({ ts: -1 }).limit(30).toArray();
    // How songs ended: played through, skipped, failed, or cut by the session
    // ending ("stop": someone stopped it, everyone left, the bot was
    // disconnected, removed from the server, or restarted), with the average
    // time a song had played by then.
    const endsBy = async (from, to) => {
      const rows = await ev.aggregate([
        { $match: { kind: "track", event: { $in: ["finish", "skip", "stop", "error"] }, ts: range(from, to) } },
        { $group: { _id: { event: "$event", reason: { $cond: [{ $eq: ["$event", "stop"] }, { $ifNull: ["$reason", "unknown"] }, null] } }, n: { $sum: 1 }, avgPlayedMs: { $avg: "$playedMs" } } },
        { $sort: { "_id.event": 1, n: -1 } }
      ]).toArray();
      return rows.map((r) => ({
        event: r._id.event,
        ...(r._id.reason ? { reason: r._id.reason } : {}),
        n: r.n,
        avgPlayedSec: r.avgPlayedMs == null ? null : Math.round(r.avgPlayedMs / 1000)
      }));
    };
    out.events.trackEnds = { current: await endsBy(start, end), previous: await endsBy(prevStart, start) };
  } catch (e) { out.errors.push("events: " + e.message); }

  // Votes per bot list.
  try {
    const v = await db.collection("votes").aggregate([
      { $match: { votedAt: range(start, end) } },
      { $group: { _id: "$site", n: { $sum: 1 } } }
    ]).toArray();
    out.votes = Object.fromEntries(v.map((r) => [r._id, r.n]));
  } catch (e) { out.errors.push("votes: " + e.message); }

  // Website assistant: how much it was used and which tools it needed.
  try {
    const sa = db.collection("siteassistantlogs");
    const rows = await sa.find({ ts: range(start, end) }, { projection: { _id: 0, path: 1, tools: 1, signedIn: 1, costUsd: 1, error: 1, finishReason: 1 } }).toArray();
    const tools = {}; const paths = {}; let cost = 0, errors = 0, signedIn = 0;
    for (const r of rows) {
      (r.tools || []).forEach((t) => { const k = typeof t === "string" ? t : t && t.name; if (k) tools[k] = (tools[k] || 0) + 1; });
      if (r.path) paths[r.path] = (paths[r.path] || 0) + 1;
      cost += r.costUsd || 0; if (r.error) errors++; if (r.signedIn) signedIn++;
    }
    out.siteAssistant = { conversations: rows.length, signedIn, errors, costUsd: Math.round(cost * 100) / 100, tools, paths };
  } catch (e) { out.errors.push("siteAssistant: " + e.message); }

  // Configured servers (settings rows) as a proxy for admins who customised the bot.
  try {
    out.guildSettingsRows = await db.collection("guildsettings").estimatedDocumentCount();
  } catch (e) { out.errors.push("settings: " + e.message); }

  process.stdout.write(JSON.stringify(out));
}

// Run when executed: the runner pipes this file to `node -`, where it is the
// "[stdin]" module and not require.main. A test that requires it only gets
// the pure parts.
if (require.main === module || module.id === "[stdin]") {
  console.log = console.info = console.warn = console.error; // stdout carries only the JSON
  main()
    .catch((e) => { process.stdout.write(JSON.stringify({ fatal: e.message })); process.exitCode = 1; })
    .finally(async () => {
      try { await mongoose.disconnect(); } catch {}
      try { await dist("shared/services/redis").closeRedis(); } catch {}
      setTimeout(() => process.exit(), 500).unref();
    });
}

module.exports = { returningServers, refusedCommands, gameStarts };
