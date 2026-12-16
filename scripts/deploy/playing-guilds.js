// Read-only, run by remote-deploy.sh inside a bot container:
//   docker exec -i -e QUIET_MIN=10 -w /app music-bot node - < scripts/deploy/playing-guilds.js
// Prints how many servers had a song start, finish, skip or resume in the last
// QUIET_MIN minutes (botevents), i.e. how many are probably listening now.
// Prints "?" when the database cannot be read; the deploy then goes ahead.
const mongoose = require("mongoose");
const minutes = Math.max(1, Number(process.env.QUIET_MIN) || 10);
(async () => {
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
  const since = new Date(Date.now() - minutes * 60000);
  const guilds = await mongoose.connection.db
    .collection("botevents")
    .distinct("guildId", { kind: "track", event: { $in: ["start", "finish", "skip", "resume"] }, ts: { $gte: since } });
  console.log(guilds.length);
  process.exit(0);
})().catch(() => {
  console.log("?");
  process.exit(0);
});
