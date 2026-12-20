// Read-only, run by remote-deploy.sh inside a bot container:
//   docker exec -i -e QUIET_MIN=10 -w /app music-bot node - < scripts/deploy/playing-guilds.js
// Prints how many servers had a PERSON at the bot in the last QUIET_MIN
// minutes (botevents): a slash command, or a song someone asked for that
// started, finished, was skipped or resumed. Songs autoplay picked carry one
// of the fleet's own bot ids as requester and do not count: an autoplay-only
// server resumes fine after a restart, and one that plays around the clock
// would otherwise hold every deploy for the full wait.
// Prints "?" when the database cannot be read within TIMEOUT_MS; the deploy
// then goes ahead.
const path = require("path");

const TIMEOUT_MS = 10000;
const TRACK_EVENTS = ["start", "finish", "skip", "resume"];

/** Query for the events that show a person at the bot since `since`. */
function humanActivityFilter(since, botIds) {
  return {
    ts: { $gte: since },
    guildId: { $type: "string" },
    $or: [
      { kind: "command" },
      { kind: "track", event: { $in: TRACK_EVENTS }, requestedById: { $type: "string", $nin: [...botIds] } }
    ]
  };
}

/** The fleet's bot user ids (= application ids), from the container's own fleet registry. */
function fleetBotIds(configuredInstances, env) {
  return configuredInstances(env).map((m) => m.applicationId);
}

async function main() {
  const timer = setTimeout(() => {
    console.log("?");
    process.exit(0);
  }, TIMEOUT_MS);
  const mongoose = require("mongoose");
  const { configuredInstances } = require(path.join(process.cwd(), "dist/shared/fleet"));
  const botIds = fleetBotIds(configuredInstances, process.env);
  if (botIds.length === 0) throw new Error("no fleet ids");
  const minutes = Math.max(1, Number(process.env.QUIET_MIN) || 10);
  await mongoose.connect(process.env.MONGODB_URI, {
    serverSelectionTimeoutMS: 4000,
    connectTimeoutMS: 4000,
    socketTimeoutMS: 6000
  });
  const since = new Date(Date.now() - minutes * 60000);
  const guilds = await mongoose.connection.db
    .collection("botevents")
    .distinct("guildId", humanActivityFilter(since, botIds), { maxTimeMS: 4000 });
  clearTimeout(timer);
  console.log(guilds.length);
  process.exit(0);
}

// Piped into `node -`, this file is the "[stdin]" module, not require.main.
// A test that requires it only gets the pure parts.
if (require.main === module || module.id === "[stdin]") {
  main().catch(() => {
    console.log("?");
    process.exit(0);
  });
}

module.exports = { humanActivityFilter, fleetBotIds, TRACK_EVENTS };
