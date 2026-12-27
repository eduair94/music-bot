import { Client } from "discord.js";
import { TelemetryService } from "./services/telemetry";
import { errorEvent } from "./services/telemetry/events";
import { Bot } from "./structs/Bot";
import { moduleIntents, modulePartials } from "./structs/moduleLoader";
import { clientOptions, presenceWorthKeeping } from "./utils/gateway";
import { hasPresenceIntent, isPrimary } from "./utils/instance";

function reportProcessError(error: unknown): void {
  try {
    const telemetry = TelemetryService.getInstance();
    telemetry.noteError("process", error);
    telemetry.record(errorEvent({ scope: "process", error }));
  } catch {
    // never let telemetry break error handling
  }
}

// Keep the bot alive on stray async errors (stream teardown, extractor failures, etc.)
process.on("unhandledRejection", (reason) => {
  console.error("[Process] ❌ Unhandled rejection:", reason);
  reportProcessError(reason);
});

process.on("uncaughtException", (error) => {
  console.error("[Process] ❌ Uncaught exception:", error);
  reportProcessError(error);
});

// Graceful shutdown: stop voice connections and close connections cleanly
// so restarts (pm2/docker) don't leave the bot lingering in voice channels.
let shuttingDown = false;
async function shutdown(signal: string, { resume = true }: { resume?: boolean } = {}) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[Process] 🛑 ${signal} received, shutting down...`);

  const timeout = setTimeout(() => {
    console.error("[Process] ⏱️ Shutdown timed out, forcing exit");
    process.exit(1);
  }, 10_000);

  TelemetryService.getInstance().stop();

  // Sessions in progress are saved first, while there is time: the next start
  // picks them up where the music was cut (services/resume). Not when this bot
  // is being stopped for good: its panels must not promise a return.
  try {
    const { forgetSessions, saveSessions } = await import("./services/resume/sessions");
    if (resume) {
      const saved = await saveSessions(bot.client);
      if (saved) console.log(`[Process] 💾 Saved ${saved} session(s) to resume after the restart`);
    } else {
      await forgetSessions(bot.client);
    }
  } catch (error) {
    console.error("[Process] Saving sessions failed:", error);
  }

  // Goodbyes, side by side and each within its time: the music comes back only after the last one.
  const { INSTANCE, isLinked, isPrimary } = await import("./utils/instance");
  const atMost = (ms: number, task: () => Promise<unknown>) =>
    Promise.race([task().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, ms).unref())]);
  await Promise.all([
    atMost(2000, async () => {
      if (!isPrimary) return;
      const { SupportServerService } = await import("./services/supportServer");
      await SupportServerService.getInstance().markRestarting();
    }),
    // Private bots are this process's children: end them cleanly (they start again with the primary).
    atMost(5000, async () => {
      if (!isPrimary) return;
      const { BotManagerService } = await import("./services/botManager");
      await BotManagerService.getInstance().shutdown();
    }),
    // Live dashboards: this instance is going away in each of its servers.
    atMost(2000, async () => {
      const { isRedisAvailable, publishGuildEvent } = await import("./shared/services/redis");
      if (isLinked || !(await isRedisAvailable())) return;
      await Promise.allSettled(
        bot.client.guilds.cache.map((guild) => publishGuildEvent(guild.id, { type: "fleet", instance: INSTANCE, online: false, inGuild: true }))
      );
    }),
    // Open "vote the next song" ballots say they closed, while the connection is still up.
    atMost(2000, async () => {
      const { closeAllRounds } = await import("./services/partyVote");
      await closeAllRounds();
    })
  ]);

  try {
    const { DiscordPlayerService } = await import("./services/discordPlayer");
    const player = DiscordPlayerService.getInstance().getPlayer();
    // Voice channel statuses ("♪ Song") outlive the bot unless cleared.
    if (player) {
      const { clearVoiceStatus } = await import("./services/voiceStatus");
      await Promise.allSettled(player.nodes.cache.map((queue) => clearVoiceStatus(bot.client, queue.channel?.id)));
    }
    await player?.destroy();
  } catch (error) {
    console.error("[Process] Player teardown failed:", error);
  }

  try {
    const { DatabaseService } = await import("./services/database");
    await DatabaseService.getInstance().disconnect();
  } catch (error) {
    console.error("[Process] Database disconnect failed:", error);
  }

  try {
    await bot.client.destroy();
  } catch (error) {
    console.error("[Process] Client destroy failed:", error);
  }

  clearTimeout(timeout);
  console.log("[Process] 👋 Shutdown complete");
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
// pm2 on Windows signals shutdown via IPC message instead of POSIX signals
process.on("message", (msg) => {
  if (msg === "shutdown") void shutdown("pm2 shutdown");
  // The bot manager stopping a private bot for good (its owner's Stop, a membership that ended).
  if (msg === "stop") void shutdown("stopped by its manager", { resume: false });
});
// A private bot whose manager (the primary) died must not keep playing unsupervised.
if (process.env.LINKED_BOT_ID) process.on("disconnect", () => void shutdown("manager disconnected"));

export const bot = new Bot(
  // Guild and voice state events, plus what feature modules listen to on the
  // primary; presences too on an instance listed in PRESENCE_INTENT_INSTANCES
  // (listen along). See utils/gateway.ts.
  new Client(clientOptions(hasPresenceIntent, presenceWorthKeeping, isPrimary ? moduleIntents() : [], isPrimary ? modulePartials() : []))
);
