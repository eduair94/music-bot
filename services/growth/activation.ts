import { ButtonBuilder, ButtonStyle, type Client, ContainerBuilder } from "discord.js";
import { GuildAcquisition, type IGuildAcquisition } from "../../models/GuildAcquisition";
import { pseudoClientId, sendGaEvents } from "../../shared/gaMeasurement";
import { SUPPORT_INVITE_URL } from "../../shared/links";
import { mention } from "../../structs/commandRegistry";
import { localeForGuild } from "../../utils/guildLocale";
import { i18n, runWithLocale } from "../../utils/i18n";
import { isPrimary } from "../../utils/instance";
import { addClip, sendWithClipFallback } from "../clipMedia";
import { DatabaseService } from "../database";
import { pickChannel } from "../welcome";
import { activationNudgeEligible, activationNudgeWindow } from "./logic";

/**
 * Activation nudge: a server that added Bypass 24-72 h ago and never played a
 * song gets ONE short "ready when you are" card (how to start, Quick setup,
 * help), in the same channel the welcome card picks. Primary only, hourly,
 * claimed in Mongo (`activationNudgeAt`) before posting so it never repeats.
 * Never pings. Whether it works: rows with firstPlayAt > activationNudgeAt.
 */

const SWEEP_MS = 60 * 60 * 1000;
const FIRST_SWEEP_MS = 5 * 60 * 1000;
/** Upper bound per sweep, so a backlog never floods Discord. */
const MAX_PER_SWEEP = 20;

let started = false;

export function buildActivationNudge(withClip = true): ContainerBuilder {
  const text = [
    `### 🎧 ${i18n.__("growth.activation.title")}`,
    i18n.__mf("growth.activation.body", { play: mention("play"), radio: mention("radio") }),
    `-# ${i18n.__("growth.activation.hint")}`
  ].join("\n");
  const container = new ContainerBuilder().setAccentColor(0xf8aa2a).addTextDisplayComponents((t) => t.setContent(text));
  if (withClip) addClip(container, "first-song");
  return container.addActionRowComponents((row) =>
      row.setComponents(
        new ButtonBuilder().setCustomId("setup:open").setEmoji("⚡").setLabel(i18n.__("welcome.setup")).setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId("help:open").setEmoji("📖").setLabel(i18n.__("welcome.commands")).setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setURL(SUPPORT_INVITE_URL).setEmoji("💬").setLabel(i18n.__("welcome.support")).setStyle(ButtonStyle.Link)
      )
    );
}

/** One pass: remind every eligible quiet server the primary is in. Returns how many were reminded. */
export async function sweepActivationNudges(client: Client, now = Date.now()): Promise<number> {
  if (!isPrimary || !DatabaseService.getInstance().isConnected()) return 0;
  const { joinedAfter, joinedBefore } = activationNudgeWindow(now);
  const rows = await GuildAcquisition.find({
    joinedAt: { $gte: joinedAfter, $lte: joinedBefore },
    firstPlayAt: { $exists: false },
    leftAt: { $exists: false },
    activationNudgeAt: { $exists: false },
    backfilled: { $ne: true }
  })
    .limit(MAX_PER_SWEEP)
    .lean<IGuildAcquisition[]>();

  let sent = 0;
  for (const row of rows) {
    if (!activationNudgeEligible(row, now)) continue;
    const guild = client.guilds.cache.get(row.guildId);
    if (!guild) continue;
    const channel = pickChannel(guild);
    if (!channel) continue;
    // Claim first: two primaries (deploy overlap) or a song arriving meanwhile never double-post.
    const claim = await GuildAcquisition.updateOne(
      { guildId: row.guildId, activationNudgeAt: { $exists: false }, firstPlayAt: { $exists: false } },
      { $set: { activationNudgeAt: new Date(now) } }
    );
    if (claim.modifiedCount !== 1) continue;
    try {
      const locale = await localeForGuild(guild);
      await sendWithClipFallback(channel, (withClip) => runWithLocale(locale, () => buildActivationNudge(withClip)));
      sent++;
      console.log(`[Growth] Activation nudge posted in ${guild.name} (${guild.id}) #${channel.name}`);
      await sendGaEvents({ clientId: pseudoClientId(`guild.${guild.id}`) }, [{ name: "activation_nudge", params: { source: row.ref } }]);
    } catch (error) {
      console.warn(`[Growth] Activation nudge failed for ${guild.id}:`, (error as Error)?.message ?? error);
    }
  }
  return sent;
}

/** Primary ready: first sweep after 5 minutes, then hourly. Never throws. */
export function startActivationNudges(client: Client): void {
  if (!isPrimary || started) return;
  started = true;
  const tick = () =>
    void sweepActivationNudges(client).catch((error) => console.warn("[Growth] Activation sweep failed:", (error as Error)?.message ?? error));
  setTimeout(tick, FIRST_SWEEP_MS).unref();
  setInterval(tick, SWEEP_MS).unref();
  console.log("[Growth] Activation nudges on: hourly, servers quiet 24-72 h after joining");
}
