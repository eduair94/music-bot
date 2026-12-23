import { ChatInputCommandInteraction, GuildMember, MessageFlags, PermissionsBitField, RepliableInteraction, SlashCommandBuilder } from "discord.js";
import { aiAccess, AI_RADIO_BATCH, consumeQuota, genBucket, refundQuota } from "../services/ai/aiAccess";
import { ClaudeCallError } from "../services/ai/claudeCredits";
import { generatePlaylist, MAX_PROMPT_LENGTH, songLine } from "../services/ai/playlistGenerator";
import { ensureAutoplayNext } from "../services/autoplay";
import { DiscordPlayerService } from "../services/discordPlayer";
import { PlayerPanelService } from "../services/playerPanel";
import { TelemetryService } from "../services/telemetry";
import { commandEvent, noteRefusal, takeRefusal, takeRefusalQuery, takeWait } from "../services/telemetry/events";
import { isStationId, RADIO_STATIONS, RadioRequest, shuffledSeeds, startRadio, STATION_IDS } from "../services/radio";
import { noteFeatureUse } from "../services/tips/featureUse";
import { registerComponentHandler } from "../structs/componentRouter";
import { aiFailureMessage, aiQuotaMessage, aiTrialNote, publicReply } from "../utils/aiReplies";
import { currentLocale, i18n } from "../utils/i18n";
import { awaitVoiceJoin, runPlay } from "../utils/playFlow";
import { serverRuleMessage } from "../utils/serverRules";
import play from "./play";

/** A pick in a station menu (services/stationMenu.ts): the same as `/radio station`, under the same server rules. */
registerComponentHandler("radio", async (interaction, [action, place]) => {
  if (action !== "station" || !interaction.isStringSelectMenu() || !interaction.inCachedGuild()) return;
  const id = interaction.values[0];
  if (!isStationId(id)) return interaction.reply({ content: i18n.__("router.expired"), flags: MessageFlags.Ephemeral });

  const startedAt = Date.now();
  const record = (error?: unknown) => {
    const refused = takeRefusal(interaction);
    if (error === undefined && !refused) void noteFeatureUse(interaction.guild, "radio");
    TelemetryService.getInstance().record(
      commandEvent({
        guildId: interaction.guildId,
        userId: interaction.user.id,
        command: "radio",
        subcommand: `menu:${place}`,
        ok: error === undefined,
        error,
        durationMs: Date.now() - startedAt,
        refused,
        waitedMs: takeWait(interaction),
        query: takeRefusalQuery(interaction)
      })
    );
  };
  try {
    // Blacklist, allowed channels, disabled command; the play path checks the DJ rule and a running game.
    const refused = await serverRuleMessage(interaction, "radio");
    if (refused) {
      noteRefusal(interaction, "serverRule");
      await interaction.reply({ content: refused, flags: MessageFlags.Ephemeral });
    } else {
      await startStation(interaction, id);
    }
  } catch (error) {
    record(error ?? "unknown");
    throw error;
  }
  record();
});

/**
 * /radio — endless music that keeps going after the queue runs out.
 *
 *   song:    related songs from one song or artist
 *   station: a genre station (lo-fi, rock, latin…)
 *   prompt:  AI DJ — Claude picks songs for a description ("rainy night jazz")
 *   none:    a radio from the song playing now
 */
export default {
  data: new SlashCommandBuilder()
    .setName("radio")
    .setDescription(i18n.__("radio.description"))
    .addStringOption((option) =>
      option.setName("song").setDescription(i18n.__("radio.optionSong")).setRequired(false).setAutocomplete(true)
    )
    .addStringOption((option) =>
      option
        .setName("station")
        .setDescription(i18n.__("radio.optionStation"))
        .setRequired(false)
        .addChoices(...STATION_IDS.map((id) => ({ name: `${RADIO_STATIONS[id].emoji} ${i18n.__(`radio.station.${id}`)}`, value: id })))
    )
    .addStringOption((option) =>
      option.setName("prompt").setDescription(i18n.__("radio.optionPrompt")).setRequired(false).setMaxLength(MAX_PROMPT_LENGTH)
    ),
  cooldown: 5,
  category: "music",
  permissions: [PermissionsBitField.Flags.Connect, PermissionsBitField.Flags.Speak],
  autocomplete: play.autocomplete,

  async execute(interaction: ChatInputCommandInteraction<"cached">) {
    const song = interaction.options.getString("song")?.trim();
    const station = interaction.options.getString("station");
    const prompt = interaction.options.getString("prompt")?.trim();

    const chosen = [song, station, prompt].filter(Boolean).length;
    if (chosen > 1) {
      noteRefusal(interaction, "pickOne");
      return interaction.reply({ content: `📻 ${i18n.__("radio.pickOne")}`, flags: MessageFlags.Ephemeral });
    }
    if (prompt) return startAiRadio(interaction, prompt);
    if (station && isStationId(station)) return startStation(interaction, station);
    if (song) return startSongRadio(interaction, song);
    return startFromCurrent(interaction);
  }
};

async function confirm(interaction: RepliableInteraction<"cached">, line: string) {
  await interaction.followUp({ content: line, allowedMentions: { parse: [] } }).catch(() => undefined);
}

async function begin(
  interaction: RepliableInteraction<"cached">,
  query: string,
  request: RadioRequest,
  outcome?: { handedOff: boolean }
) {
  const result = await runPlay({ interaction, query, radio: request, outcome });
  if (!result) return null;
  startRadio(result.queue, request, result.track, interaction.user);
  void ensureAutoplayNext(result.queue).then((added) => added && PlayerPanelService.getInstance().refresh(result.queue));
  PlayerPanelService.getInstance().refresh(result.queue, true);
  return result;
}

async function startSongRadio(interaction: ChatInputCommandInteraction<"cached">, song: string) {
  const result = await begin(interaction, song, { kind: "song", label: song, startedBy: interaction.user.id });
  if (result) await confirm(interaction, `📻 ${i18n.__mf("radio.started", { title: result.track.title })}`);
}

async function startStation(interaction: RepliableInteraction<"cached">, id: (typeof STATION_IDS)[number]) {
  const [first, ...more] = shuffledSeeds(id);
  const name = i18n.__(`radio.station.${id}`);
  const result = await begin(interaction, first, { kind: "station", label: id, anchorQueries: more, startedBy: interaction.user.id });
  if (result) await confirm(interaction, `${RADIO_STATIONS[id].emoji} ${i18n.__mf("radio.stationStarted", { station: name })}`);
}

async function startFromCurrent(interaction: ChatInputCommandInteraction<"cached">) {
  const queue = DiscordPlayerService.getInstance().getQueue(interaction.guildId);
  const track = queue && !queue.deleted ? queue.currentTrack : null;
  if (!queue || !track) {
    noteRefusal(interaction, "noQueue");
    return interaction.reply({ content: `📻 ${i18n.__("radio.noQueue")}`, flags: MessageFlags.Ephemeral });
  }
  const member = interaction.member as GuildMember;
  if (member.voice.channelId !== queue.channel?.id) {
    noteRefusal(interaction, "notInVoice");
    return interaction.reply({ content: `🔇 ${i18n.__("radio.notInVoice")}`, flags: MessageFlags.Ephemeral });
  }
  startRadio(queue, { kind: "song", label: track.title, startedBy: interaction.user.id }, track, interaction.user);
  void ensureAutoplayNext(queue).then((added) => added && PlayerPanelService.getInstance().refresh(queue));
  PlayerPanelService.getInstance().refresh(queue, true);
  return interaction.reply({ content: `📻 ${i18n.__mf("radio.started", { title: track.title })}`, allowedMentions: { parse: [] } });
}

/** AI DJ radio for a prompt (also behind /ai radio). */
export async function startAiRadio(interaction: ChatInputCommandInteraction<"cached">, prompt: string) {
  // Outside voice, the member is given the time to join, before the AI is asked (like /play).
  if (!(await awaitVoiceJoin(interaction))) return;
  // Premium and quota lookups hit Mongo and Discord: defer first (3-second deadline).
  // After a wait the notice is the reply, and what follows edits it.
  if (!interaction.deferred && !interaction.replied) await interaction.deferReply();
  const access = await aiAccess(interaction.user.id, interaction.guildId);
  const bucket = genBucket(access);
  if (!(await consumeQuota(bucket, interaction.guildId, access.daily))) {
    noteRefusal(interaction, "aiQuota");
    return interaction.editReply(publicReply(aiQuotaMessage(access)));
  }

  const language = currentLocale();
  let playlist;
  try {
    playlist = await generatePlaylist({ prompt, count: AI_RADIO_BATCH, language, feature: "ai_radio" });
  } catch (error) {
    await refundQuota(bucket, interaction.guildId, access);
    const reason = error instanceof ClaudeCallError ? error.reason : "error";
    if (reason === "error") console.error("[radio] AI radio failed:", error);
    noteRefusal(interaction, `ai_${reason}`);
    return interaction.editReply({ content: aiFailureMessage(reason) });
  }

  const [first, ...rest] = playlist.tracks;
  const outcome = { handedOff: false };
  const result = await begin(interaction, songLine(first), {
    kind: "ai",
    label: prompt,
    prompt,
    pending: rest,
    batchLimit: access.radioBatches,
    language,
    startedBy: interaction.user.id
  }, outcome);
  if (!result) {
    // Refused (or nothing found): give the use back. Played by another fleet instance: it counts.
    if (!outcome.handedOff) await refundQuota(bucket, interaction.guildId, access);
    return;
  }
  const lines = [`🤖 ${i18n.__mf("radio.aiStarted", { title: playlist.title })}`];
  if (playlist.description) lines.push(`-# ${playlist.description}`);
  const trial = await aiTrialNote(access, interaction.guildId);
  if (trial) lines.push(`-# ${trial}`);
  await confirm(interaction, lines.join("\n"));
}
