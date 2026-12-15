import { ChatInputCommandInteraction, MessageFlags, SlashCommandBuilder } from "discord.js";
import { DiscordPlayerService } from "../services/discordPlayer";
import { runOnInstance, servingInstance } from "../services/fleet/dispatcher";
import { GuildSettingsService } from "../services/guildSettings";
import { endPartyRound, voteFromInteraction } from "../services/partyVote";
import { clampLiveSeconds, LIVE_SECONDS_MAX, LIVE_SECONDS_MIN } from "../services/partyVoteLogic";
import { mention } from "../structs/commandRegistry";
import { descriptionLocalizations, i18n } from "../utils/i18n";
import { denialMessage } from "../utils/permissions";
import { songAutocomplete } from "./play";
import { settingsVerdict } from "./settings/permissions";

/** A forwarded /party vote: as long as a forwarded /play may take (services/fleet/dispatcher.ts). */
const PARTY_VOTE_TIMEOUT_MS = 25_000;

/**
 * Listen together (services/partyVote.ts). `/vote` is the top.gg vote, so
 * the feature is named for what servers use it for: listening parties.
 * /party vote [song] — open a vote on the next song, or nominate a song onto the open one.
 * /party mode [enabled] [liveseconds] — party mode: a vote for every song (server setting).
 */
export default {
  data: new SlashCommandBuilder()
    .setName("party")
    .setDescription(i18n.__("party.description"))
    .addSubcommand((sub) =>
      sub
        .setName("vote")
        .setDescription(i18n.__("party.vote.description"))
        .setDescriptionLocalizations(descriptionLocalizations("party.vote.description") ?? {})
        .addStringOption((option) =>
          option
            .setName("song")
            .setDescription(i18n.__("party.vote.optionSong"))
            .setDescriptionLocalizations(descriptionLocalizations("party.vote.optionSong") ?? {})
            .setAutocomplete(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("mode")
        .setDescription(i18n.__("party.mode.description"))
        .setDescriptionLocalizations(descriptionLocalizations("party.mode.description") ?? {})
        .addBooleanOption((option) =>
          option
            .setName("enabled")
            .setDescription(i18n.__("party.mode.optionEnabled"))
            .setDescriptionLocalizations(descriptionLocalizations("party.mode.optionEnabled") ?? {})
        )
        .addIntegerOption((option) =>
          option
            .setName("liveseconds")
            .setDescription(i18n.__("party.mode.optionLiveSeconds"))
            .setDescriptionLocalizations(descriptionLocalizations("party.mode.optionLiveSeconds") ?? {})
            .setMinValue(LIVE_SECONDS_MIN)
            .setMaxValue(LIVE_SECONDS_MAX)
        )
    ),
  cooldown: 3,
  category: "queue",
  autocomplete: songAutocomplete,

  async execute(interaction: ChatInputCommandInteraction<"cached">) {
    if (interaction.options.getSubcommand() === "mode") return setMode(interaction);
    const song = interaction.options.getString("song")?.trim() || null;
    // Another Bypass instance plays in the member's channel: the round is that instance's.
    const instance = await servingInstance(interaction);
    // The ballot is public in the session's channel; what comes back here (where it is, or why not) is the member's.
    // Settings, a search and the related-songs lookup can take longer than the bus's usual 8 s.
    if (instance) {
      return runOnInstance(interaction, instance, { command: "partyvote", params: song ? { query: song } : {} }, "🗳️", {
        timeoutMs: PARTY_VOTE_TIMEOUT_MS,
        ephemeral: true
      });
    }
    const queue = DiscordPlayerService.getInstance().getQueue(interaction.guildId);
    return voteFromInteraction(interaction, queue, song, "command");
  }
};

/** /party mode: show or change the server's party mode, by the "settings" rule. */
async function setMode(interaction: ChatInputCommandInteraction<"cached">): Promise<unknown> {
  const enabled = interaction.options.getBoolean("enabled");
  const liveSeconds = interaction.options.getInteger("liveseconds");
  const service = GuildSettingsService.getInstance();
  const reply = (content: string) => interaction.reply({ content, flags: MessageFlags.Ephemeral });

  if (enabled === null && liveSeconds === null) {
    const settings = await service.getSettings(interaction.guildId);
    return reply(
      `🎉 ${i18n.__mf("party.mode.status", {
        state: i18n.__(settings.partyMode ? "party.mode.stateOn" : "party.mode.stateOff"),
        seconds: clampLiveSeconds(settings.partyLiveSeconds)
      })}`
    );
  }

  const verdict = await settingsVerdict(interaction);
  if (!verdict.ok) return reply(denialMessage(verdict));

  const updates: { partyMode?: boolean; partyLiveSeconds?: number } = {};
  if (enabled !== null) updates.partyMode = enabled;
  if (liveSeconds !== null) updates.partyLiveSeconds = clampLiveSeconds(liveSeconds);
  const saved = await service.updateSettings(interaction.guildId, updates);
  if (!saved) return reply(`⚠️ ${i18n.__("party.mode.saveFailed")}`);
  // Turned off: this instance's open party round goes now; other instances open no new ones.
  if (enabled === false) await endPartyRound(interaction.guildId);
  const seconds = clampLiveSeconds(saved.partyLiveSeconds);
  return reply(saved.partyMode ? `🎉 ${i18n.__mf("party.mode.on", { seconds })}` : `🔕 ${i18n.__mf("party.mode.off", { command: mention("party", "vote") })}`);
}
