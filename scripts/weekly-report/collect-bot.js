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

/** A visit ends when nobody asks for a song in a server for this long. */
const VISIT_GAP_MS = 8 * 3_600_000;
/** Requests that never pause this long start a new visit every so often. */
const VISIT_MAX_MS = 24 * 3_600_000;

/**
 * When each of a server's visits started (ms, oldest first). A visit is a
 * run of songs people asked for with less than VISIT_GAP_MS from one start
 * to the next (calendar days would split an evening that crosses midnight
 * UTC in two). Only a request says someone is there: what autoplay queued
 * (`a: true`) is no visit and keeps none going, however long it plays.
 * Requests that never pause (around the clock, or a queue left looping)
 * start a new visit VISIT_MAX_MS into the last, so such a server counts
 * once a day and is not lost for having started before the week did.
 */
function visitStarts(plays) {
  const asked = plays
    .filter((play) => play.a !== true)
    .map((play) => new Date(play.t).getTime())
    .sort((a, b) => a - b);
  const starts = [];
  let last = -Infinity;
  for (const at of asked) {
    const from = starts.length ? starts[starts.length - 1] : -Infinity;
    if (at - last >= VISIT_GAP_MS || at - from >= VISIT_MAX_MS) starts.push(at);
    last = at;
  }
  return starts;
}

/**
 * Servers that came back. `rows` is one per server with every song it
 * started in the play history (`t` when, `a` whether autoplay queued it);
 * `start` opens the week reported, `prevStart` the one before. A visit
 * belongs to the week it started in. `firstSeen` = the server's first visit
 * the history still holds is this week's; `cameBack` = it visited this week
 * and that was not its first visit.
 */
function returningServers(rows, start, prevStart) {
  const from = start.getTime();
  const prevFrom = prevStart.getTime();
  const out = { visitedThisWeek: 0, visitedLastWeek: 0, both: 0, firstSeen: 0, cameBack: 0, visits: { "1": 0, "2": 0, "3+": 0 } };
  for (const row of rows) {
    const visits = visitStarts(row.plays);
    const thisWeek = visits.filter((at) => at >= from).length;
    const lastWeek = visits.some((at) => at >= prevFrom && at < from);
    if (lastWeek) out.visitedLastWeek++;
    if (!thisWeek) continue;
    out.visitedThisWeek++;
    if (lastWeek) out.both++;
    if (thisWeek === visits.length) out.firstSeen++;
    if (visits.length > 1) out.cameBack++;
    out.visits[thisWeek >= 3 ? "3+" : String(thisWeek)]++;
  }
  return out;
}

/** The server a command typed in a direct message is logged under (structs/Bot.ts). */
const DIRECT_MESSAGES = "dm";

/**
 * Commands the bot answered but did nothing for ("notInVoice",
 * "premium:stay_24_7"), the most frequent first. `rows` is one per command
 * and reason, with the server of every refusal. Direct messages count in
 * `n` and are no server.
 */
function refusedCommands(rows) {
  const serversIn = (guilds) => new Set(guilds.filter((guild) => guild !== DIRECT_MESSAGES)).size;
  return rows
    .map((row) => ({ command: row._id.command || "unknown", refused: row._id.refused, n: row.n, servers: serversIn(row.guilds) }))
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

/**
 * One-tap feedback (kind "feedback" botevents) per place it was asked:
 * `session` = the ended player card, `checkin` = the day-3 check-in. `rows`
 * is one per (source, event, rating, reason) with its count. A suggestion is
 * an answer with reason "suggestion" and no rating. `answerRate` = answers per
 * ask (a check-in can get several answers, one per member).
 */
function feedbackAnswers(rows) {
  const out = {};
  for (const row of rows) {
    const { source, event, rating, reason } = row._id;
    const place = (out[source || "unknown"] ??= { asked: 0, answered: 0, up: 0, down: 0, suggestions: 0, reasons: {}, answerRate: null });
    if (event === "asked") {
      place.asked += row.n;
      continue;
    }
    place.answered += row.n;
    if (rating === "up") place.up += row.n;
    else if (rating === "down") place.down += row.n;
    if (reason === "suggestion") place.suggestions += row.n;
    else if (reason) place.reasons[reason] = (place.reasons[reason] || 0) + row.n;
  }
  for (const place of Object.values(out)) place.answerRate = place.asked ? Math.round((place.answered / place.asked) * 100) / 100 : null;
  return out;
}

/** How long the bot waits for a member to join (JOIN_WAIT_MS in utils/playFlow.ts; a test keeps them equal). */
const JOIN_WAIT_MS = 10 * 60_000;

/**
 * Music asked for from outside a voice channel waits for its member to join
 * one (`waitedMs` on the command's event). `events` are those command
 * events (a few a week). Each wait ended one way:
 * - `timedOut`: nobody joined (refused "notInVoice" after the whole wait);
 * - `askedAgain`: the member asked again and the newer request took over;
 * - `joinedNotPlayed`: the member joined, then the request was refused or
 *   failed (no results, or they left before the song was found: also
 *   "notInVoice", but after a shorter wait);
 * - `played`: the member joined and the request went on.
 * `avgJoinS` is how long joining took, over the waits that ended in a join.
 */
function joinWaits(events) {
  const out = { played: 0, joinedNotPlayed: 0, timedOut: 0, askedAgain: 0, servers: 0, avgJoinS: null };
  const servers = new Set();
  let joinedMs = 0;
  for (const event of events) {
    servers.add(event.guildId);
    if (event.refused === "askedAgain") {
      out.askedAgain++;
      continue;
    }
    // A timer never fires early; the second of slack covers how the wait was measured.
    if (event.refused === "notInVoice" && event.waitedMs >= JOIN_WAIT_MS - 1000) {
      out.timedOut++;
      continue;
    }
    if (event.ok === false || event.refused) out.joinedNotPlayed++;
    else out.played++;
    joinedMs += event.waitedMs;
  }
  const joined = out.played + out.joinedNotPlayed;
  if (joined) out.avgJoinS = Math.round(joinedMs / joined / 1000);
  out.servers = servers.size;
  return out;
}

/** Commands whose accepted request should start a song (the AI ones only by default: `play:False` looks the same here). */
const SILENT_PLAY_COMMANDS = ["play", "playnow", "playnext", "play_spotify", "play_file", "radio", "ai", "bus:play"];
/** Maximum time between a fleet play and its slash command. */
const HANDOVER_MS = 15_000;
/** How long an accepted request may take to start its song before it counts as silent. */
const SILENT_PLAY_MS = 90_000;
/** A song that started less than this long before a request, with no end since, is still playing. */
const STILL_PLAYING_MS = 6 * 3_600_000;

// Both timestamps mark completion. The primary normally finishes after the
// helper, once it has relayed the result to Discord. Only match overlapping
// requests. Older bus events without a duration keep the original window.
function isHandOver(bus, slash) {
  if (slash.command === "bus:play" || !SILENT_PLAY_COMMANDS.includes(slash.command) || slash.refused || slash.ok === false) return false;
  if (slash.guildId !== bus.guildId || slash.userId !== bus.userId) return false;
  const gap = +new Date(slash.ts) - +new Date(bus.ts);
  return Math.abs(gap) <= HANDOVER_MS && gap <= (slash.durationMs ?? 0) && -gap <= (bus.durationMs ?? HANDOVER_MS);
}

/**
 * Requests the bot accepted that never made a sound: an accepted play
 * command (not refused, not failed) after which its server saw no song
 * start, resume or fail within SILENT_PLAY_MS, while nothing was playing
 * there (a song queued behind another one is not expected to start).
 * Members see a confirmation and then silence, so they type it again: one
 * server sent 5 such requests in 8 minutes on 2026-12-04, another 4 in 16
 * minutes on 12-08. Web-panel plays (`bus:play`) count too, except a
 * hand-over of a /play the same server just sent (that /play is counted).
 * `commands` are the accepted command events of the week,
 * `tracks` the track events from STILL_PLAYING_MS before it to
 * SILENT_PLAY_MS after it.
 */
function silentPlays(commands, tracks) {
  const byGuild = new Map();
  for (const t of tracks) {
    if (!byGuild.has(t.guildId)) byGuild.set(t.guildId, []);
    byGuild.get(t.guildId).push({ at: +new Date(t.ts), event: t.event });
  }
  for (const list of byGuild.values()) list.sort((a, b) => a.at - b.at);
  const out = { accepted: 0, silent: 0, servers: 0, byCommand: {}, examples: [] };
  const servers = new Set();
  for (const c of commands) {
    if (!SILENT_PLAY_COMMANDS.includes(c.command) || c.refused || c.ok === false) continue;
    const at = +new Date(c.ts);
    if (c.command === "bus:play" && commands.some((other) => isHandOver(c, other))) continue;
    out.accepted++;
    const list = byGuild.get(c.guildId) || [];
    const before = list.filter((t) => t.at <= at && t.at >= at - STILL_PLAYING_MS).pop();
    if (before && (before.event === "start" || before.event === "resume")) continue;
    const sounded = list.some((t) => t.at >= at && t.at <= at + SILENT_PLAY_MS && ["start", "resume", "error"].includes(t.event));
    if (sounded) continue;
    const name = c.subcommand ? `${c.command} ${c.subcommand}` : c.command;
    out.silent++;
    out.byCommand[name] = (out.byCommand[name] || 0) + 1;
    servers.add(c.guildId);
    if (out.examples.length < 8) out.examples.push({ ts: new Date(at).toISOString().slice(0, 16), command: name, server: String(c.guildId).slice(-5) });
  }
  out.servers = servers.size;
  return out;
}

// Report causes, never the raw error text. It can contain a member's query,
// a URL or a different video ID for each occurrence of the same failure.
const ERROR_CAUSES = [
  [/confirm you.{1,3}re not a bot/i, "YouTube bot check"],
  [/confirm your age|age[- ]restricted/i, "YouTube age restriction"],
  [/private video|video unavailable/i, "Video unavailable"],
  [/incomplete YouTube ID/i, "Invalid YouTube link"],
  [/unknown interaction/i, "Unknown interaction"],
  [/^panel:/i, "Player panel failed"],
  [/unexpected server response: 5\d\d/i, "Upstream server error"],
  [/^the station stopped sending audio/i, "Station stopped"],
  [/^parse error:/i, "Invalid response"],
  [/the operation was aborted/i, "Operation aborted"],
];

async function topErrors(events) {
  const groups = new Map();
  for await (const event of events) {
    const message = event.message ?? event.error ?? event.name ?? event.event ?? "";
    const cause = ERROR_CAUSES.find(([pattern]) => pattern.test(message))?.[1];
    const label = cause ?? (event.scope ? `Other ${event.scope} error` : "unknown");
    const group = groups.get(label) ?? { _id: label, n: 0, last: event.ts };
    group.n++;
    if (event.ts > group.last) group.last = event.ts;
    groups.set(label, group);
  }
  return [...groups.values()].sort((a, b) => b.n - a.n || b.last - a.last).slice(0, 10);
}

/**
 * How songs' audio was got (`fetchMs`, `fetchedBy`, `fetchWhy` of their
 * "start", recorded since 2026-12-29): per way, how many and the wait in
 * seconds (median, worst tenth); and why the others were not "fast".
 */
function songFetches(starts) {
  const ways = {};
  const why = {};
  for (const s of starts) {
    (ways[s.fetchedBy] ??= []).push(s.fetchMs);
    if (s.fetchWhy) why[s.fetchWhy] = (why[s.fetchWhy] ?? 0) + 1;
  }
  const seconds = (sorted, share) => Math.round(sorted[Math.floor(share * (sorted.length - 1))] / 100) / 10;
  const by = {};
  for (const [way, times] of Object.entries(ways)) {
    times.sort((a, b) => a - b);
    by[way] = { n: times.length, p50s: seconds(times, 0.5), p90s: seconds(times, 0.9) };
  }
  return { songs: starts.length, by, why };
}

/**
 * Songs whose sound was cut (`cutMs` of their end, recorded since 2026-12-31):
 * how many had 5 s or more without sound, in how many servers, and the median
 * and worst tenth of all, in seconds. About 0.1 s closes every song.
 */
const CUT_MS = 5000;
function songCuts(ends) {
  const cuts = ends.map((e) => e.cutMs).sort((a, b) => a - b);
  const cut = ends.filter((e) => e.cutMs >= CUT_MS);
  const seconds = (share) => (cuts.length ? Math.round(cuts[Math.floor(share * (cuts.length - 1))] / 100) / 10 : null);
  return { songs: ends.length, cut: cut.length, servers: new Set(cut.map((e) => e.guildId)).size, p50s: seconds(0.5), p90s: seconds(0.9) };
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

  // Servers that came back, by visits (see visitStarts): every song the
  // history holds, per server.
  try {
    const rows = await db.collection("playhistory").aggregate([
      { $match: { playedAt: range(new Date(end.getTime() - HISTORY_DAYS * DAY), end) } },
      { $group: { _id: "$guildId", plays: { $push: { t: "$playedAt", a: "$autoplay" } } } }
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
    // One-tap feedback asked on the ended player and the day-3 check-in (the answers themselves are in "feedbacks").
    out.events.feedback = feedbackAnswers(await ev.aggregate([
      { $match: { kind: "feedback", ts: range(start, end) } },
      { $group: { _id: { source: "$source", event: "$event", rating: "$rating", reason: "$reason" }, n: { $sum: 1 } } }
    ]).toArray());
    // What people searched for when /play found nothing (recorded since the deploy after 2026-12-10).
    out.events.noResultsQueries = await ev.find(
      { kind: "command", refused: "noResults", query: { $type: "string" }, ts: range(start, end) },
      { projection: { _id: 0, ts: 1, command: 1, query: 1 } }
    ).sort({ ts: -1 }).limit(15).toArray();
    out.events.joinWaits = joinWaits(await ev.find(
      { kind: "command", waitedMs: { $gt: 0 }, waitedFor: { $ne: "channel" }, ts: range(start, end) },
      { projection: { _id: 0, ok: 1, refused: 1, waitedMs: 1, guildId: 1 } }
    ).toArray());
    out.events.silentPlays = silentPlays(
      await ev.find(
        { kind: "command", command: { $in: SILENT_PLAY_COMMANDS }, ts: range(start, end) },
        { projection: { _id: 0, ts: 1, guildId: 1, userId: 1, durationMs: 1, command: 1, subcommand: 1, ok: 1, refused: 1 } }
      ).toArray(),
      await ev.find(
        { kind: "track", ts: range(new Date(start.getTime() - STILL_PLAYING_MS), new Date(end.getTime() + SILENT_PLAY_MS)) },
        { projection: { _id: 0, ts: 1, guildId: 1, event: 1 } }
      ).toArray()
    );
    out.events.topErrors = await topErrors(ev.find(
      { kind: "error", ts: range(start, end) },
      { projection: { _id: 0, ts: 1, scope: 1, message: 1, error: 1, name: 1, event: 1 } }
    ));
    out.events.guildChanges = await ev.find(
      { kind: "guild", ts: range(start, end) },
      { projection: { _id: 0, ts: 1, event: 1, name: 1, memberCount: 1, reason: 1 } }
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
    out.events.songFetches = songFetches(
      await ev.find({ kind: "track", event: "start", fetchedBy: { $exists: true }, ts: range(start, end) }, { projection: { _id: 0, fetchMs: 1, fetchedBy: 1, fetchWhy: 1 } }).toArray()
    );
    out.events.songCuts = songCuts(
      await ev.find({ kind: "track", cutMs: { $exists: true }, ts: range(start, end) }, { projection: { _id: 0, guildId: 1, cutMs: 1 } }).toArray()
    );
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

module.exports = { returningServers, refusedCommands, gameStarts, feedbackAnswers, joinWaits, JOIN_WAIT_MS, silentPlays, SILENT_PLAY_MS, songFetches, songCuts, topErrors };
