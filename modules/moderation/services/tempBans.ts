import { type Client, DiscordAPIError, Events, RESTJSONErrorCodes } from "discord.js";
import { localeForGuild } from "../../../utils/guildLocale";
import { i18n, runWithLocale } from "../../../utils/i18n";
import { auditReason } from "./caseLogic";
import { claimTempBan, createCase, dueTempBans, releaseTempBan, type CaseRecord } from "./cases";
import { getModerationSettings } from "./config";
import { discordError } from "./guards";
import { postCase, postNotice } from "./modLog";

/**
 * Temporary bans end on their own. The end time lives in the case
 * (`pending` + `expiresAt`), not in a timer, so a restart loses nothing: a
 * sweep every 30 seconds lifts every ban that is due, including ones that
 * fell due while the bot was down.
 *
 * Each bot lifts only the bans it made (`botId`): a premium private bot or a
 * fleet instance may be the only Bypass in that server, and every process
 * sweeping its own bans means no ban is lifted twice. Claiming a ban is one
 * atomic update, so even two processes of the same bot never both act.
 */

const SWEEP_MS = 30_000;

/** Errors that will not go away by retrying: the ban is gone, or the bot may not lift it. */
const FINAL_ERRORS = new Set<number>([RESTJSONErrorCodes.UnknownBan, RESTJSONErrorCodes.UnknownUser, RESTJSONErrorCodes.MissingPermissions]);

async function liftBan(client: Client<true>, entry: CaseRecord): Promise<void> {
  if (!entry.targetId || !(await claimTempBan(entry.guildId, entry.number))) return;
  const guild = client.guilds.cache.get(entry.guildId);
  // The bot left the server: nobody can lift it from here.
  if (!guild) return;

  const locale = await localeForGuild(guild);
  const reason = runWithLocale(locale, () => i18n.__mf("moderation.result.tempBanEnded", { number: entry.number }));
  try {
    await guild.bans.remove(entry.targetId, auditReason(client.user.username, reason));
  } catch (error) {
    const code = error instanceof DiscordAPIError ? Number(error.code) : null;
    if (code === RESTJSONErrorCodes.UnknownBan) return; // Someone lifted it by hand.
    if (code !== null && FINAL_ERRORS.has(code)) {
      const settings = await getModerationSettings(guild.id).catch(() => null);
      const text = runWithLocale(locale, () =>
        i18n.__mf("moderation.result.tempBanUnbanFailed", { user: `<@${entry.targetId}>`, number: entry.number, error: discordError(error) })
      );
      if (settings) await postNotice(guild, settings, `⚠️ ${text}`);
      return;
    }
    // A network blip or a Discord outage: try again on the next sweep.
    await releaseTempBan(entry.guildId, entry.number).catch((releaseError) =>
      // Stays claimed: this ban is not retried until someone lifts it by hand.
      console.error(`[Moderation] Could not give temporary ban #${entry.number} in ${entry.guildId} back to the sweep:`, releaseError)
    );
    console.warn(`[Moderation] Temporary ban #${entry.number} in ${entry.guildId} not lifted yet:`, discordError(error));
    return;
  }

  try {
    const unban = await createCase({
      guildId: guild.id,
      action: "unban",
      targetId: entry.targetId,
      targetName: entry.targetName,
      moderatorId: client.user.id,
      reason,
      botId: client.user.id,
      auto: true,
      causeCase: entry.number
    });
    const settings = await getModerationSettings(guild.id);
    await runWithLocale(locale, () => postCase(guild, settings, unban));
  } catch (error) {
    console.error(`[Moderation] Lifted temporary ban #${entry.number} in ${guild.id} but could not record it:`, error);
  }
}

let sweeping = false;

/** One pass over the due bans of this bot. Exported for tests and for a manual run. */
export async function sweepTempBans(client: Client<true>, now: Date = new Date()): Promise<void> {
  if (sweeping) return;
  sweeping = true;
  try {
    for (const entry of await dueTempBans(client.user.id, now)) await liftBan(client, entry);
  } catch (error) {
    console.warn("[Moderation] Temporary-ban sweep failed:", discordError(error));
  } finally {
    sweeping = false;
  }
}

/** Starts the sweep once the client is ready (module setup runs before login). */
export function startTempBanSweep(client: Client): void {
  const start = (ready: Client<true>) => {
    void sweepTempBans(ready);
    setInterval(() => void sweepTempBans(ready), SWEEP_MS).unref();
  };
  if (client.isReady()) start(client);
  else client.once(Events.ClientReady, start);
}
