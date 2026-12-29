import { GuildQueue, QueueRepeatMode, Track } from "discord-player";
import {
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  ChannelType,
  ComponentType,
  ContainerBuilder,
  GuildMember,
  Message,
  MessageFlags,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
  SeparatorSpacingSize,
  TextBasedChannel
} from "discord.js";
import { commands } from "../structs/commandRegistry";
import { registerComponentHandler } from "../structs/componentRouter";
import { listenerNews } from "../structs/listenerNews";
import { commandGroup } from "../shared/permissions";
import { trackedInviteUrl } from "../shared/growth";
import { SITE_URL, SPOTIFY_PROVIDER_HOST, SPOTIFY_PROVIDER_URL } from "../shared/links";
import { formatDuration, isHttpUrl, linkLabel, progressBar, safeText, truncate } from "../utils/format";
import { localeForGuild, localeForInteraction } from "../utils/guildLocale";
import { i18n, runWithLocale } from "../utils/i18n";
import { isLinked } from "../utils/instance";
import { canUse, denialMessage, isRequesterOf } from "../utils/permissions";
import { isCommandDisabled } from "../utils/serverRules";
import { ensureAutoplayNext, isAutoplayTrack, playPrevious } from "./autoplay";
import { isStationId, RADIO_STATIONS, RadioSession } from "./radio";
import { DiscordPlayerService, hasSongOn, isGuessGameQueue, QueueMetadata, stopReason } from "./discordPlayer";
import { scheduleDelete } from "./expiringPosts";
import { ideaButton, reportButton } from "./feedback/open";
import { addSessionActions, prepareSessionOffer, recordSessionAsk, releaseSessionOffer, type SessionOffer } from "./sessionEnd";
import { takeSession } from "./session/log";
import { GuildSettingsService } from "./guildSettings";
import { withTimeout } from "./growth/logic";
import { type EndedSession, maybeShareNudge } from "./growth/nudge";
import { onAirOf, onOnAirChange } from "./stations/onAir";
import { isLiveTrack } from "./sourceQueries";
import { PanelRef, RESUME_MAX_AGE_MS } from "./resume/logic";
import { panelPlacement, pinnedElsewhere } from "./panelPlacement";
import { canGoLive, openLiveLyrics } from "./liveLyrics";
import { findLyrics } from "./lyrics";
import { buildQueueView } from "./queueView";
import { TelemetryService } from "./telemetry";
import { panelErrorEvent } from "./telemetry/events";
import { clearVoiceStatus, nowPlayingStatus, setVoiceStatus } from "./voiceStatus";
import { voteInsteadOfSkip } from "./voteSkip";

const DEFAULT_ACCENT = 0xf8aa2a;
const V2 = MessageFlags.IsComponentsV2;
const NO_MENTIONS = { parse: [] as never[] };
const FROZEN_PANEL_TTL_MS = 3 * 60 * 1000;
/**
 * A finished panel with something to press (a guess-the-song game, the 👍/👎
 * question, Save as server playlist) stays longer: people are still in voice.
 */
export const FROZEN_PANEL_WITH_BUTTONS_TTL_MS = 10 * 60 * 1000;
/** "Restarting" stays until the session is back (services/resume replaces it) or clearly isn't coming. */
const RESTARTING_PANEL_TTL_MS = RESUME_MAX_AGE_MS;
const SETTINGS_TIMEOUT_MS = 1_500;

function summaryContainer(text: string, accent = DEFAULT_ACCENT): ContainerBuilder {
  return new ContainerBuilder().setAccentColor(accent).addTextDisplayComponents((t) => t.setContent(text));
}

/**
 * What the ended panel says. With autoplay off the small print suggests it;
 * with autoplay on the queue only ends when no related song was found.
 */
export function endedSummary(autoplayOn: boolean): string {
  const hint = autoplayOn ? "player.keepPlayingNothing" : "player.endedAutoplayHint";
  return `🏁 ${i18n.__("player.ended")}\n-# ${i18n.__(hint)}`;
}

/**
 * The panel once the music ended (the queue ran out, or it was stopped): its
 * summary line and what to do next. `keepPlaying`: ♾️ turns autoplay on and
 * carries on from the last song (PlayerPanelService.keepPlaying). `game`: 🎮
 * starts guess the song (services/guessGame.ts). `session`: "How did it
 * sound?" 👍/👎 and/or Save as server playlist (services/sessionEnd.ts).
 * `pass`: 🎟️ today's tasks (modules/rewards). `earned`: what the listeners
 * earned in the session (structs/listenerNews.ts). `feedback`: report a problem or
 * suggest an idea (services/feedback/open.ts).
 */
export function buildEndedPanel(
  text: string,
  offer: { keepPlaying?: boolean; game?: boolean; pass?: boolean; earned?: string | null; session?: SessionOffer | null; feedback?: boolean } = {}
): ContainerBuilder {
  const container = summaryContainer(text);
  if (offer.earned) container.addTextDisplayComponents((t) => t.setContent(offer.earned!));
  const buttons: ButtonBuilder[] = [];
  if (offer.keepPlaying) {
    buttons.push(
      new ButtonBuilder().setCustomId("player:keepplaying").setEmoji("♾️").setLabel(i18n.__("player.keepPlaying")).setStyle(ButtonStyle.Primary)
    );
  }
  if (offer.game) {
    buttons.push(
      new ButtonBuilder().setCustomId("guessplay:panel").setEmoji("🎮").setLabel(i18n.__("guess.panelButton")).setStyle(ButtonStyle.Success)
    );
  }
  if (offer.pass) {
    buttons.push(tasksButton("card"));
  }
  if (buttons.length) container.addActionRowComponents((row) => row.setComponents(buttons));
  if (offer.session) addSessionActions(container, offer.session);
  if (offer.feedback) container.addActionRowComponents((row) => row.setComponents(reportButton("card"), ideaButton("card")));
  return container;
}

/** "Today's tasks": opens the presser's own Pass, privately (modules/rewards). `from` says where it was pressed. */
function tasksButton(from: "panel" | "card"): ButtonBuilder {
  return new ButtonBuilder().setCustomId(`rewards:open:${from}`).setEmoji("🎟️").setLabel(i18n.__("player.todaysTasks")).setStyle(ButtonStyle.Secondary);
}

/** What a server's cards show of the Pass: the button to it, and the names of who earned something. */
interface PassLine {
  button: boolean;
  news: boolean;
}

/** A server's settings, null while they are unknown. */
async function knownSettings(guildId: string) {
  try {
    const settings = await withTimeout(GuildSettingsService.getInstance().getSettings(guildId), SETTINGS_TIMEOUT_MS, null);
    return settings && !settings.unread ? settings : null;
  } catch (error) {
    console.warn(`[Panel] Settings of ${guildId} not read:`, (error as Error)?.message ?? error);
    return null;
  }
}

/**
 * The Pass answers on the main bot only, and a server can turn it off, or just
 * the names (/settings behavior levelups). Nothing while its settings are unknown.
 */
async function passLineOf(guildId: string): Promise<PassLine> {
  const settings = await knownSettings(guildId);
  if (!settings) return { button: false, news: false };
  const off = settings.disabledCommands?.includes("pass") || settings.disabledModules?.includes("rewards");
  return { button: commands.has("pass") && !off, news: settings.levelUps !== false };
}

function accentFrom(hex: string | undefined | null): number {
  const parsed = parseInt((hex || "").replace("#", ""), 16);
  return Number.isNaN(parsed) ? DEFAULT_ACCENT : parsed;
}

/** Who is asking to use a control: a press on a button, or a command that offers one. */
type ControlUser = Pick<ButtonInteraction<"cached">, "member" | "guild">;

/**
 * Resolves once the queue has let go of its song. A stop that keeps the queue
 * (24/7) takes about a tenth of a second to play out; until then the queue
 * still names the song and reports itself as playing. Gives up after `limitMs`.
 */
async function musicOver(queue: GuildQueue, limitMs = 1500): Promise<void> {
  const until = Date.now() + limitMs;
  while (!queue.deleted && hasSongOn(queue) && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** `channel`, when it can take messages and the bot may view it and send there. */
function postable(queue: GuildQueue, channel: TextBasedChannel | undefined): TextBasedChannel | null {
  if (!channel || !("send" in channel)) return null;
  const me = queue.guild.members.me;
  if (me && "permissionsFor" in channel) {
    const perms = (channel as any).permissionsFor(me);
    if (!perms?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) return null;
  }
  return channel;
}

/** Whether Discord refused an edit because the message is not there any more (a member or a clean-up bot deleted it). */
function messageGone(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === RESTJSONErrorCodes.UnknownMessage;
}

function currentTrackOf(queue: GuildQueue): Track | null {
  const metadata = (queue.metadata || {}) as QueueMetadata;
  return queue.currentTrack ?? metadata.currentTrack ?? null;
}

function loopLabel(mode: QueueRepeatMode): string {
  if (mode === QueueRepeatMode.TRACK) return i18n.__("player.loopTrack");
  if (mode === QueueRepeatMode.QUEUE) return i18n.__("player.loopQueue");
  return i18n.__("player.loopOff");
}

/**
 * One live "now playing" panel per server: a Components V2 message whose
 * buttons keep working for as long as the bot runs (and after restarts,
 * because they are routed by custom id rather than a collector).
 */
/** "💿 From the album X" / "📃 From the playlist X" for a song queued from a collection; "" otherwise. */
export function collectionLine(track: Track): string {
  const collection = track.playlist;
  if (!collection?.title) return "";
  const name = isHttpUrl(collection.url) ? `[${linkLabel(collection.title, 60)}](${collection.url})` : safeText(collection.title, 60);
  const album = collection.type === "album";
  return `-# ${album ? "💿" : "📃"} ${i18n.__mf(album ? "player.fromAlbum" : "player.fromPlaylist", { title: name })}`;
}

/** "🎶 On air: Artist - Song" for a station that names what it plays; "" otherwise. */
function onAirLine(track: Track): string {
  const title = onAirOf(track);
  return title ? `-# 🎶 ${i18n.__mf("stations.onAir", { title: safeText(title, 90) })}` : "";
}

export class PlayerPanelService {
  private static instance: PlayerPanelService;
  private panels = new Map<string, PanelRef>();
  private chains = new Map<string, Promise<unknown>>();
  private refreshTimers = new Map<string, NodeJS.Timeout>();
  /** Ended cards still up that name who earned something, with those words. */
  private recaps = new Map<string, Set<{ message: Message; earned: string }>>();

  public static getInstance(): PlayerPanelService {
    if (!this.instance) this.instance = new PlayerPanelService();
    return this.instance;
  }

  private constructor() {
    registerComponentHandler("player", (interaction, args) => {
      if (!interaction.isButton()) return;
      return this.handleButton(interaction, args[0]);
    });
  }

  /**
   * Resolves once the panel work queued so far for the server is done: a
   * post made after it (a party-mode ballot) lands below the song's panel.
   */
  public idle(guildId: string): Promise<void> {
    return (this.chains.get(guildId) ?? Promise.resolve()).then(
      () => undefined,
      () => undefined
    );
  }

  /** Serialize panel work per guild so rapid skips never produce two panels. */
  private enqueue<T>(guildId: string, task: () => Promise<T>): Promise<T | undefined> {
    const previous = this.chains.get(guildId) ?? Promise.resolve();
    const next = previous.then(task, task).catch((error) => {
      console.error("[PlayerPanel] Task failed:", error);
      return undefined;
    });
    this.chains.set(guildId, next);
    void next.finally(() => {
      if (this.chains.get(guildId) === next) this.chains.delete(guildId);
    });
    return next;
  }

  // ---------------------------------------------------------------- render

  /** Build the panel for the queue's current state, in the server's language. */
  public async render(queue: GuildQueue): Promise<ContainerBuilder> {
    const locale = await localeForGuild(queue.guild);
    let accent = DEFAULT_ACCENT;
    try {
      accent = accentFrom((await GuildSettingsService.getInstance().getSettings(queue.guild.id)).embedColor);
    } catch {
      /* default accent */
    }
    const pass = await passLineOf(queue.guild.id);
    return runWithLocale(locale, () => this.buildContainer(queue, accent, pass));
  }

  private buildContainer(queue: GuildQueue, accent: number, pass: PassLine = { button: false, news: false }): ContainerBuilder {
    const track = currentTrackOf(queue);
    const metadata = (queue.metadata || {}) as QueueMetadata;
    const container = new ContainerBuilder().setAccentColor(accent);

    if (!track) {
      container.addTextDisplayComponents((t) => t.setContent(i18n.__("player.nothingPlaying")));
      return container;
    }

    const paused = queue.node.isPaused();
    const isLive = isLiveTrack(track);
    const title = isHttpUrl(track.url) ? `[${linkLabel(track.title, 90)}](${track.url})` : safeText(track.title, 90);
    const by = isAutoplayTrack(track)
      ? (track.metadata as { aiRadio?: boolean } | null)?.aiRadio
        ? `🤖 ${i18n.__("radio.aiPick")}`
        : i18n.__("player.autoplayPick")
      : track.requestedBy && !track.requestedBy.bot
        ? i18n.__mf("player.requestedBy", { user: `<@${track.requestedBy.id}>` })
        : (track.metadata as { partyVote?: boolean } | null)?.partyVote
          ? `🗳️ ${i18n.__("party.panelPick")}`
          : "";
    const meta = [safeText(track.author, 60), isLive ? `🔴 ${i18n.__("player.live")}` : track.durationMS ? `\`${formatDuration(track.durationMS)}\`` : "", by]
      .filter(Boolean)
      .join(" · ");

    const header = [
      `-# ${paused ? "⏸" : "▶"} ${paused ? i18n.__("player.paused") : i18n.__("player.nowPlaying")}`,
      `### ${title}`,
      meta,
      onAirLine(track),
      collectionLine(track)
    ]
      .filter(Boolean)
      .join("\n");

    if (isHttpUrl(track.thumbnail)) {
      container.addSectionComponents((section) =>
        section
          .addTextDisplayComponents((t) => t.setContent(header))
          .setThumbnailAccessory((thumb) => thumb.setURL(track.thumbnail).setDescription(truncate(track.title, 200)))
      );
    } else {
      container.addTextDisplayComponents((t) => t.setContent(header));
    }

    // Progress + state line
    const lines: string[] = [];
    if (!isLive) {
      const stamp = queue.node.getTimestamp();
      const current = stamp?.current.value ?? 0;
      // An episode whose feed gives no length: the time played, with no bar to fill.
      lines.push(
        track.durationMS
          ? `\`${formatDuration(current)}\` ${progressBar(current, track.durationMS, 18)} \`${formatDuration(track.durationMS)}\``
          : `\`${formatDuration(current)}\``
      );
    }
    const state = [`🔊 ${i18n.__mf("player.volume", { volume: queue.node.volume })}`];
    if (queue.repeatMode !== QueueRepeatMode.OFF) state.push(`🔁 ${loopLabel(queue.repeatMode)}`);
    if (metadata.autoplay) state.push(radioLabel(metadata.radio) ?? `♾️ ${i18n.__("player.autoplayOn")}`);
    if (metadata.stay247) state.push(`🌙 ${i18n.__("player.stay247On")}`);
    // What the encoder really sends (services/audioEncoder.ts), not the tier's label.
    if (metadata.encodedKbps) state.push(`🎚️ Opus ${metadata.encodedKbps} kbps`);
    lines.push(state.join(" · "));

    const next = queue.tracks.at(0);
    if (next) {
      const nextTitle = linkLabel(next.title, 60);
      lines.push(
        "-# " +
          (queue.tracks.size > 1
            ? i18n.__mf("player.upNextMore", { title: nextTitle, count: queue.tracks.size - 1 })
            : i18n.__mf("player.upNext", { title: nextTitle }))
      );
    } else {
      lines.push("-# " + (metadata.autoplay ? i18n.__("player.upNextAutoplay") : i18n.__("player.queueEmpty")));
    }
    lines.push(`-# ${i18n.__mf("common.poweredBy", { provider: `[${SPOTIFY_PROVIDER_HOST}](${SPOTIFY_PROVIDER_URL})` })}`);
    container.addTextDisplayComponents((t) => t.setContent(lines.join("\n")));
    container.addSeparatorComponents((s) => s.setDivider(true).setSpacing(SeparatorSpacingSize.Small));

    const loopOn = queue.repeatMode !== QueueRepeatMode.OFF;
    container.addActionRowComponents((row) =>
      row.setComponents(
        new ButtonBuilder().setCustomId("player:prev").setEmoji("⏮️").setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId("player:toggle")
          .setEmoji(paused ? "▶️" : "⏸️")
          .setStyle(paused ? ButtonStyle.Success : ButtonStyle.Primary),
        new ButtonBuilder().setCustomId("player:skip").setEmoji("⏭️").setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId("player:stop").setEmoji("⏹️").setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId("player:queue").setEmoji("📜").setStyle(ButtonStyle.Secondary)
      )
    );
    container.addActionRowComponents((row) =>
      row.setComponents(
        new ButtonBuilder()
          .setCustomId("player:loop")
          .setEmoji(queue.repeatMode === QueueRepeatMode.TRACK ? "🔂" : "🔁")
          .setStyle(loopOn ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId("player:shuffle").setEmoji("🔀").setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId("player:voldown").setEmoji("🔉").setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId("player:volup").setEmoji("🔊").setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId("player:autoplay")
          .setEmoji("♾️")
          .setStyle(metadata.autoplay ? ButtonStyle.Success : ButtonStyle.Secondary)
      )
    );
    const extras = [
      new ButtonBuilder().setCustomId("player:lyrics").setEmoji("🎤").setLabel(i18n.__("player.lyricsButton")).setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId("player:save").setEmoji("💾").setLabel(i18n.__("player.saveButton")).setStyle(ButtonStyle.Secondary),
      // Follows the playing song's artist for the clicker (commands/releases.ts).
      new ButtonBuilder().setCustomId("releases:followtrack").setEmoji("🔔").setLabel(i18n.__("player.followButton")).setStyle(ButtonStyle.Secondary)
    ];
    // Listening together (services/partyVote.ts): the room votes the next song. The row had room for it.
    if (commands.has("party")) {
      extras.push(new ButtonBuilder().setCustomId("party:open").setEmoji("🗳️").setLabel(i18n.__("party.panelButton")).setStyle(ButtonStyle.Secondary));
    }
    // Everyone in the voice channel sees this panel: the cheapest way for a listener to take Bypass home.
    // Private (linked) bots belong to their owner, so they never advertise Bypass.
    if (!isLinked) {
      extras.push(
        new ButtonBuilder()
          .setStyle(ButtonStyle.Link)
          .setURL(trackedInviteUrl(SITE_URL, "bot-player"))
          .setEmoji("➕")
          .setLabel(i18n.__("player.inviteButton"))
      );
    }
    container.addActionRowComponents((row) => row.setComponents(...extras));

    const news = pass.news ? listenerNews()?.latest(queue.guild.id) : null;
    const line = `-# ${news ?? `🎟️ ${i18n.__("player.tasksLine")}`}`;
    if (pass.button) {
      container.addSectionComponents((section) =>
        section.addTextDisplayComponents((t) => t.setContent(line)).setButtonAccessory(tasksButton("panel"))
      );
    } else if (news) {
      container.addTextDisplayComponents((t) => t.setContent(line));
    }

    return container;
  }

  private finalContainer(text: string, accent = DEFAULT_ACCENT): ContainerBuilder {
    return summaryContainer(text, accent);
  }

  // ------------------------------------------------------------ lifecycle

  /**
   * The session's text channel, when the bot may post there (the panel, party
   * mode's ballots). When that channel was deleted while the music plays, it
   * is the chat of the voice channel: else the listeners lose the controls.
   */
  public async channelFor(queue: GuildQueue): Promise<TextBasedChannel | null> {
    const channel = ((queue.metadata || {}) as QueueMetadata).channel;
    const deleted = channel && queue.guild.channels?.cache.has(channel.id) === false && !channel.isThread?.();
    return postable(queue, (deleted ? queue.channel ?? undefined : channel) as TextBasedChannel | undefined);
  }

  /** The server's pinned player channel (/settings player), when it is set and the bot may post there. */
  private pinnedChannel(queue: GuildQueue, playerChannelId: string | null | undefined): TextBasedChannel | null {
    if (!playerChannelId) return null;
    return postable(queue, queue.guild.channels.cache.get(playerChannelId) as TextBasedChannel | undefined);
  }

  private async fetchPanel(queue: GuildQueue): Promise<Message | null> {
    const ref = this.panels.get(queue.guild.id);
    if (!ref) return null;
    const channel = queue.guild.channels.cache.get(ref.channelId);
    if (!channel || !channel.isTextBased()) return null;
    return channel.messages.fetch(ref.messageId).catch(() => null);
  }

  /** A new song started: move the panel to the bottom of the channel (or edit it in place). */
  public announce(queue: GuildQueue): Promise<unknown> {
    // Guess-the-song: no panel and no voice status, they would give the answer away.
    if (isGuessGameQueue(queue)) return Promise.resolve();
    // Shutting down with the session saved: its panel already says so, and a new one would be orphaned.
    if (((queue.metadata || {}) as QueueMetadata).restarting) return Promise.resolve();
    const guildId = queue.guild.id;
    const track = currentTrackOf(queue);
    if (track) {
      void setVoiceStatus(queue.player.client, queue.channel?.id, nowPlayingStatus(track.title, track.author));
    }

    return this.enqueue(guildId, async () => {
      const settings = await GuildSettingsService.getInstance().getSettings(guildId).catch(() => null);
      if (settings && settings.announceNowPlaying === false) return;

      const pinned = this.pinnedChannel(queue, settings?.playerChannelId);
      const channel = pinned ?? (await this.channelFor(queue));
      if (!channel || !("send" in channel)) return;

      const container = await this.render(queue);
      const existing = this.panels.get(guildId) ?? null;
      const placement = panelPlacement({
        existing,
        channelId: channel.id,
        lastMessageId: (channel as { lastMessageId?: string | null }).lastMessageId ?? null,
        pinned: Boolean(pinned)
      });

      if (placement === "edit") {
        const message = await this.fetchPanel(queue);
        // A deleted panel can still be in the cache: then the song gets a new one.
        const edited = await message?.edit({ components: [container], flags: V2, allowedMentions: NO_MENTIONS }).catch((error: unknown) => {
          if (!messageGone(error)) throw error;
          return null;
        });
        // The session may have ended meanwhile: no player for it then.
        if (edited || queue.deleted) return;
      }

      if (existing) {
        const old = await this.fetchPanel(queue);
        await old?.delete().catch(() => undefined);
      }

      const sent = await channel.send({ components: [container], flags: V2, allowedMentions: NO_MENTIONS }).catch((error: unknown) => {
        // Prod 2026-12-12: "Missing Access" right after a first song, with View + Send granted on the
        // cached channel. Record what Discord said and where, then let the task log it as before.
        const kind = "type" in channel ? ChannelType[(channel as { type: ChannelType }).type] : undefined;
        TelemetryService.getInstance().record(panelErrorEvent({ error, channel: kind ?? "unknown", guildId }));
        throw error;
      });
      this.panels.set(guildId, { channelId: sent.channelId, messageId: sent.id });
    });
  }

  /**
   * /nowplaying: answer with a fresh panel and make it the live one, so the
   * controls sit at the bottom of the channel again. With a pinned player
   * channel (/settings player) the live panel stays there: elsewhere the
   * member gets a private copy whose buttons work the same.
   */
  public async repost(queue: GuildQueue, interaction: import("discord.js").ChatInputCommandInteraction<"cached">): Promise<unknown> {
    const guildId = queue.guild.id;
    if (isGuessGameQueue(queue)) {
      return interaction.reply({ content: `🎮 ${i18n.__("player.guessRunning")}`, flags: MessageFlags.Ephemeral });
    }
    const settings = await withTimeout(GuildSettingsService.getInstance().getSettings(guildId), SETTINGS_TIMEOUT_MS, null).catch(() => null);
    const pinnedId = pinnedElsewhere(this.pinnedChannel(queue, settings?.playerChannelId)?.id ?? null, interaction.channelId);
    if (pinnedId) {
      const container = await this.render(queue);
      container.addTextDisplayComponents((t) => t.setContent(`-# 📌 ${i18n.__mf("player.pinnedIn", { channel: `<#${pinnedId}>` })}`));
      return interaction.reply({ components: [container], flags: V2 | MessageFlags.Ephemeral, allowedMentions: NO_MENTIONS });
    }
    return this.enqueue(guildId, async () => {
      const container = await this.render(queue);
      const response = await interaction.reply({
        components: [container],
        flags: V2,
        allowedMentions: NO_MENTIONS,
        withResponse: true
      });
      const message = response.resource?.message;
      if (!message) return;
      const old = await this.fetchPanel(queue);
      if (old && old.id !== message.id) await old.delete().catch(() => undefined);
      this.panels.set(guildId, { channelId: message.channelId, messageId: message.id });
    });
  }

  /** State changed (pause, volume, queue…): edit the panel, at most every ~1.5 s. */
  public refresh(queue: GuildQueue, immediate = false): void {
    const guildId = queue.guild.id;
    if (!this.panels.has(guildId) || isGuessGameQueue(queue)) return;
    const run = () => {
      this.refreshTimers.delete(guildId);
      void this.enqueue(guildId, async () => {
        if (queue.deleted) return;
        const message = await this.fetchPanel(queue);
        if (!message) return;
        await message.edit({ components: [await this.render(queue)], flags: V2, allowedMentions: NO_MENTIONS }).catch((error: unknown) => {
          if (!messageGone(error)) throw error;
          // Deleted by a member: leave it at that until the next song posts its own.
          if (this.panels.get(guildId)?.messageId === message.id) this.panels.delete(guildId);
        });
      });
    };
    if (immediate) return run();
    if (this.refreshTimers.has(guildId)) return;
    this.refreshTimers.set(guildId, setTimeout(run, 1500).unref());
  }

  /** Where this server's live panel is, if it has one. */
  public panelRef(guildId: string): PanelRef | null {
    return this.panels.get(guildId) ?? null;
  }

  /**
   * Someone stopped the music: the Stop button, /stop, the dashboard.
   * Autoplay and radio end with it. The bot leaves the channel, unless 24/7
   * keeps it there: then only the music stops (nothing would bring the bot
   * back before its next restart).
   */
  public stop(queue: GuildQueue): Promise<unknown> {
    const metadata = (queue.metadata || {}) as QueueMetadata;
    metadata.autoplay = false;
    delete metadata.radio;
    if (!metadata.stay247) return Promise.resolve(queue.delete());
    // The summary is asked for first, so it says "stopped" and not "queue
    // finished" (the queue reports itself empty while the music stops).
    const summary = this.end(queue, "stopped");
    DiscordPlayerService.getInstance().stopMusic(queue);
    return summary;
  }

  /**
   * Playback ended: freeze the panel into a one-line summary. "restarting" is
   * the bot shutting down with the session saved to come back (services/resume).
   * Resolves, once the card is up, with what the session played and whether
   * the card asked how it sounded (the share nudge goes by both).
   */
  public async end(queue: GuildQueue, reason: "ended" | "stopped" | "disconnected" | "restarting"): Promise<EndedSession> {
    const guildId = queue.guild.id;
    // The session is over whatever the card says; taken now (before any await),
    // before the next song can start a new one. The song still playing (a 24/7
    // stop) counts for the time it really played.
    const session = takeSession(guildId, DiscordPlayerService.getInstance().openTrackPlayedMs(queue));
    const recap = listenerNews()?.takeRecap(guildId) ?? null;
    // A guess game never set a status; don't touch the channel's.
    if (!isGuessGameQueue(queue)) {
      void clearVoiceStatus(queue.player.client, queue.channel?.id ?? queue.connection?.joinConfig.channelId);
    }
    const timer = this.refreshTimers.get(guildId);
    if (timer) clearTimeout(timer);
    this.refreshTimers.delete(guildId);

    const asked = await this.enqueue(guildId, async () => {
      const message = await this.fetchPanel(queue);
      this.panels.delete(guildId);
      if (!message) return false;
      const locale = await localeForGuild(queue.guild);
      // Queue ran out with people still around: offer a game, unless the server turned /guess off.
      const offerGame =
        reason === "ended" && commands.has("guess") && !(await withTimeout(isCommandDisabled(guildId, "guess"), SETTINGS_TIMEOUT_MS, true));
      const over = reason === "ended" || reason === "stopped";
      // After a restart the session comes back, and its card with it.
      const { button: offerPass, news: sayEarned } = reason === "restarting" ? { button: false, news: false } : await passLineOf(guildId);
      // With autoplay off the music stopped for lack of songs: one tap keeps it going.
      const autoplayOn = Boolean(((queue.metadata || {}) as QueueMetadata).autoplay);
      // The music ended or someone stopped it: "how did it sound?" and "save as server playlist".
      const sessionOffer = over ? await prepareSessionOffer(guildId, session) : null;
      const earned = sayEarned && recap ? runWithLocale(locale, recap) : null;
      const container = runWithLocale(locale, () => {
        if (reason === "restarting") return this.finalContainer(`🔄 ${i18n.__("player.restarting")}`);
        if (reason === "stopped") return buildEndedPanel(`⏹️ ${i18n.__("player.stopped")}`, { pass: offerPass, earned, session: sessionOffer, feedback: true });
        if (reason === "disconnected") return buildEndedPanel(`👋 ${i18n.__("player.disconnected")}`, { pass: offerPass && Boolean(earned), earned });
        return buildEndedPanel(endedSummary(autoplayOn), {
          keepPlaying: !autoplayOn,
          game: offerGame,
          pass: offerPass,
          earned,
          session: sessionOffer,
          feedback: true
        });
      });
      const edited = await message.edit({ components: [container], flags: V2, allowedMentions: NO_MENTIONS }).catch(() => null);
      if (sessionOffer) {
        if (!edited) void releaseSessionOffer(guildId, sessionOffer);
        else if (sessionOffer.ask) recordSessionAsk(guildId);
      }
      // The summary is only useful for a moment; don't let finished sessions pile up in the channel.
      const withButtons = offerGame || Boolean(sessionOffer);
      const ttl = reason === "restarting" ? RESTARTING_PANEL_TTL_MS : withButtons ? FROZEN_PANEL_WITH_BUTTONS_TTL_MS : FROZEN_PANEL_TTL_MS;
      // Kept in Redis too: a restart before the timer fires must not leave the summary behind.
      if (edited) void scheduleDelete(edited, ttl);
      if (edited && earned) {
        const shown = { message: edited, earned };
        const up = this.recaps.get(guildId) ?? new Set();
        this.recaps.set(guildId, up.add(shown));
        setTimeout(() => {
          up.delete(shown);
          if (!up.size && this.recaps.get(guildId) === up) this.recaps.delete(guildId);
        }, ttl).unref();
      }
      return Boolean(edited && sessionOffer?.ask);
    });
    return { tracksPlayed: session?.tracks.length ?? 0, asked: asked === true };
  }

  /** A server's settings changed: its cards show only what they still allow, also those finished sessions left. */
  private async settingsChanged(guildId: string): Promise<void> {
    const queue = DiscordPlayerService.getInstance().getQueue(guildId);
    if (queue) this.refresh(queue);
    // In line behind a card being ended right now.
    await this.enqueue(guildId, async () => {
      // Unknown settings say nothing about the names: only a clear "off" takes them away.
      if (!this.recaps.has(guildId) || (await knownSettings(guildId))?.levelUps !== false) return;
      const up = [...this.recaps.get(guildId)!];
      this.recaps.delete(guildId);
      await Promise.all(up.map((shown) => this.withoutNames(shown.message, shown.earned)));
    });
  }

  /** Takes the line `earned` off a card left by a finished session. */
  private async withoutNames(card: Message, earned: string): Promise<void> {
    // As it is now: its buttons may have been used since. Deleted meanwhile: nothing to do.
    const message = await card.fetch().catch(() => null);
    if (!message) return;
    const components = message.components.map((component) => {
      const json = component.toJSON();
      if (json.type !== ComponentType.Container) return json;
      return { ...json, components: json.components.filter((part) => part.type !== ComponentType.TextDisplay || part.content.trim() !== earned.trim()) };
    });
    await message
      .edit({ components, flags: V2, allowedMentions: NO_MENTIONS })
      .catch((error: unknown) => console.warn("[Panel] Names not taken off an ended card:", (error as Error)?.message ?? error));
  }

  /** The queue ran out: freeze the card, then maybe the share nudge (which knows whether the card asked). */
  private finish(queue: GuildQueue): void {
    void this.end(queue, "ended").then((ended) => maybeShareNudge(queue, ended));
  }

  private readonly playOnChecks: Array<(queue: GuildQueue) => boolean> = [];

  /**
   * Something that plays on after the queue runs out (a vote about to start
   * its winner): while `check` says so, the panel stays as it is rather than
   * turning into the "queue ended" summary.
   */
  public playOnWhen(check: (queue: GuildQueue) => boolean): void {
    this.playOnChecks.push(check);
  }

  /** Whether something will play on in a queue that just ran out. */
  public willPlayOn(queue: GuildQueue): boolean {
    return this.playOnChecks.some((check) => check(queue));
  }

  /** Wire the panel to player events. Call once after the player exists. */
  public attach(): void {
    const player = DiscordPlayerService.getInstance().getPlayer();
    if (!player) return;

    player.events.on("playerStart", (queue) => {
      void this.announce(queue);
      void ensureAutoplayNext(queue).then((added) => added && this.refresh(queue));
    });
    player.events.on("playerPause", (queue) => this.refresh(queue, true));
    player.events.on("playerResume", (queue) => this.refresh(queue, true));
    player.events.on("volumeChange", (queue) => this.refresh(queue));
    player.events.on("audioTrackAdd", (queue) => this.refresh(queue));
    player.events.on("audioTracksAdd", (queue) => this.refresh(queue));
    player.events.on("audioTrackRemove", (queue) => this.refresh(queue));
    player.events.on("emptyQueue", (queue) => {
      // Between guess-the-song rounds the queue runs dry on purpose.
      if (isGuessGameQueue(queue) || this.willPlayOn(queue)) return;
      const metadata = (queue.metadata || {}) as QueueMetadata;
      // Listen along (/follow) waits for the member's next Spotify song; its own end closes the panel.
      if (metadata.follow) return;
      if (metadata.autoplay) {
        // The prefetch missed (lookup failed or the song was skipped early): try once more.
        void ensureAutoplayNext(queue).then((added) => {
          if (!added) this.finish(queue);
        });
        return;
      }
      // A good session ran its course: the ended card, then thanks + vote / add-to-server (rate limited inside).
      this.finish(queue);
    });
    // The player reports every deleted queue here first, also one it deleted
    // because the bot was disconnected or left alone: the summary says which.
    player.events.on("queueDelete", (queue) => void this.end(queue, stopReason(queue) === "stopped" ? "stopped" : "disconnected"));
    player.events.on("disconnect", (queue) => void this.end(queue, "disconnected"));
    GuildSettingsService.getInstance().onChange((guildId) => void this.settingsChanged(guildId));
    // A station's next song: the panel of the server playing it shows it.
    onOnAirChange((track) => {
      for (const queue of player.nodes.cache.values()) {
        if (queue.currentTrack === track) this.refresh(queue);
      }
    });
  }

  /**
   * Stop the music for a button that is not on the panel (the guess game's
   * "Stop the music and start the game"), by the rules of the panel's ⏹️. Resolves with
   * why the member may not, or null once no music is playing: what the
   * caller does next finds the player free. A running game is not music: it
   * is left alone. So is a session with no song on (the button outlives the
   * song it was offered for): there is nothing to stop, and stopping would
   * end its autoplay or radio, or take the queue from someone starting a game.
   */
  public async stopFor(interaction: ButtonInteraction<"cached">): Promise<string | null> {
    const queue = DiscordPlayerService.getInstance().getQueue(interaction.guildId);
    if (!queue || queue.deleted || isGuessGameQueue(queue) || !hasSongOn(queue)) return null;
    const refusal = await this.stopRefusal(interaction, queue);
    if (refusal) return refusal;
    // The summary is a message edit that can wait on Discord; the press has three seconds.
    void this.stop(queue);
    await musicOver(queue);
    return null;
  }

  /** Why the member may not stop the queue's music, by the rules of the panel's ⏹️; null when they may. */
  public stopRefusal(interaction: ControlUser, queue: GuildQueue): Promise<string | null> {
    return this.controlRefusal(interaction, "stop", currentTrackOf(queue));
  }

  /** Why the member may not cut off the song playing, by the rules of the panel's ⏭; null when they may. */
  public skipRefusal(interaction: ControlUser, queue: GuildQueue): Promise<string | null> {
    return this.controlRefusal(interaction, "skip", currentTrackOf(queue));
  }

  // -------------------------------------------------------------- buttons

  /**
   * Why the member may not use the control `action` (the name of the command
   * it stands for): they must be in the bot's voice channel and pass the
   * server's rule for the control's group. Null when they may.
   */
  private async controlRefusal(interaction: ControlUser, action: string, track: Track | null): Promise<string | null> {
    const member = interaction.member;
    const botChannelId = interaction.guild.members.me?.voice.channelId;
    if (!botChannelId || member.voice.channelId !== botChannelId) return `🔇 ${i18n.__("player.notInVoice")}`;
    const group = commandGroup(action);
    if (!group) return null;
    const verdict = await canUse(member, group, { isRequester: action === "skip" && isRequesterOf(track, member.id) });
    return verdict.ok ? null : denialMessage(verdict);
  }

  /**
   * ♾️ on the ended panel: turn autoplay on and carry on with a song related
   * to the last one. Same rules as the live panel's ♾️. The summary gives way
   * to the new song's panel; when nothing related is found it says so.
   */
  private async keepPlaying(interaction: ButtonInteraction<"cached">): Promise<unknown> {
    const ephemeral = MessageFlags.Ephemeral;
    const queue = DiscordPlayerService.getInstance().getQueue(interaction.guildId);
    // The bot already left the voice channel: there is no session to continue.
    if (!queue || queue.deleted || !interaction.guild.members.me?.voice.channelId) {
      return interaction.reply({ content: `🏁 ${i18n.__("player.ended")}`, flags: ephemeral });
    }
    if (isGuessGameQueue(queue)) {
      return interaction.reply({ content: `🎮 ${i18n.__("player.guessRunning")}`, flags: ephemeral });
    }
    const refusal = await this.controlRefusal(interaction, "autoplay", null);
    if (refusal) return interaction.reply({ content: refusal, flags: ephemeral });

    const metadata = (queue.metadata || {}) as QueueMetadata;
    metadata.autoplay = true;
    queue.metadata = metadata;
    await interaction.update({
      components: [summaryContainer(`♾️ ${i18n.__("player.autoplayEnabled")}`)],
      allowedMentions: NO_MENTIONS
    } as any);

    console.log(`[PlayerPanel] ♾️ Keep playing in ${queue.guild.name} (${queue.guild.id})`);
    // Also when autoplay was already on (an earlier press that failed half-way,
    // /autoplay after the queue ended): a lookup under way is shared, not doubled.
    const next = await ensureAutoplayNext(queue);
    if (next || queue.currentTrack) {
      // The song has its own panel (or is about to): this summary is done.
      return interaction.deleteReply().catch(() => undefined);
    }
    return interaction
      .editReply({ components: [summaryContainer(`😕 ${i18n.__("player.keepPlayingNothing")}`)], flags: V2, allowedMentions: NO_MENTIONS } as any)
      .catch(() => undefined);
  }

  private async handleButton(interaction: ButtonInteraction, action: string): Promise<unknown> {
    if (!interaction.inCachedGuild()) return;
    const ephemeral = MessageFlags.Ephemeral;
    // The ended panel's button: there is no song playing to act on.
    if (action === "keepplaying") return this.keepPlaying(interaction);

    const queue = DiscordPlayerService.getInstance().getQueue(interaction.guildId);
    const track = queue ? currentTrackOf(queue) : null;

    if (!queue || queue.deleted || !track) {
      return interaction.reply({ content: `❌ ${i18n.__("player.nothingPlaying")}`, flags: ephemeral });
    }
    if (isGuessGameQueue(queue)) {
      return interaction.reply({ content: `🎮 ${i18n.__("player.guessRunning")}`, flags: ephemeral });
    }

    const member = interaction.member as GuildMember;

    // Read-only actions: anyone can use them (lyrics follow the "lyrics_view" rule).
    if (action === "queue") {
      return interaction.reply({ ...(await buildQueueView(queue, 0)), flags: ephemeral | V2, allowedMentions: NO_MENTIONS });
    }
    if (action === "lyrics") {
      const verdict = await canUse(member, "lyrics_view");
      if (!verdict.ok) return interaction.reply({ content: denialMessage(verdict), flags: ephemeral });
      return this.replyLyrics(interaction, queue, track);
    }
    if (action === "save") return this.saveToDm(interaction, track);

    const refusal = await this.controlRefusal(interaction, action, track);
    if (refusal) {
      // ⏭ works like /skip: a member the skip rule keeps out votes instead, when the server allows votes.
      const vote = action === "skip" ? await voteInsteadOfSkip(member, queue) : null;
      return interaction.reply(vote ? (vote as any) : { content: refusal, flags: ephemeral });
    }

    const metadata = (queue.metadata || {}) as QueueMetadata;
    const update = async () =>
      interaction.update({ components: [await this.render(queue)], allowedMentions: NO_MENTIONS } as any);

    switch (action) {
      case "toggle":
        queue.node.setPaused(!queue.node.isPaused());
        return update();
      case "skip":
        queue.node.skip();
        return interaction.deferUpdate();
      case "prev":
        if (queue.history.isEmpty()) {
          return interaction.reply({ content: `⏮️ ${i18n.__("player.noPrevious")}`, flags: ephemeral });
        }
        await interaction.deferUpdate();
        return playPrevious(queue).catch(() => undefined);
      case "stop":
        await interaction.deferUpdate();
        return this.stop(queue);
      case "loop": {
        // OFF → TRACK → QUEUE → OFF (AUTOPLAY is our own metadata flag, not a repeat mode here)
        const order: number[] = [QueueRepeatMode.OFF, QueueRepeatMode.TRACK, QueueRepeatMode.QUEUE];
        const nextMode = order[(order.indexOf(queue.repeatMode) + 1) % order.length] ?? QueueRepeatMode.OFF;
        queue.setRepeatMode(nextMode as any);
        return update();
      }
      case "shuffle":
        if (queue.tracks.size < 2) {
          return interaction.reply({ content: `🔀 ${i18n.__("player.nothingToShuffle")}`, flags: ephemeral });
        }
        queue.tracks.shuffle();
        return update();
      case "voldown":
      case "volup": {
        const settings = await GuildSettingsService.getInstance().getSettings(interaction.guildId);
        const max = settings.maxVolume ?? 100;
        const step = action === "volup" ? 10 : -10;
        const target = Math.max(0, Math.min(max, queue.node.volume + step));
        if (action === "volup" && queue.node.volume >= max) {
          return interaction.reply({ content: `🔊 ${i18n.__mf("player.volumeLimit", { max })}`, flags: ephemeral });
        }
        queue.node.setVolume(target);
        return update();
      }
      case "autoplay": {
        metadata.autoplay = !metadata.autoplay;
        queue.metadata = metadata;
        await update();
        if (metadata.autoplay) {
          void ensureAutoplayNext(queue).then((added) => added && this.refresh(queue));
        } else {
          delete metadata.radio;
          // Drop the song autoplay already lined up, if it's the only one queued.
          const lined = queue.tracks.toArray().filter(isAutoplayTrack);
          for (const t of lined) queue.removeTrack(t);
        }
        return;
      }
      default:
        return interaction.reply({ content: i18n.__("router.expired"), flags: ephemeral });
    }
  }

  /**
   * 🎤 on the panel: the live synced view when the song has timed lyrics
   * (a public message that follows the player), otherwise the static lyrics
   * just for the person who asked.
   *
   * Acknowledged with deferUpdate, not deferReply: Discord turns the first
   * follow-up after a deferred reply into an edit of that (ephemeral) reply,
   * which would make the live view private.
   */
  private async replyLyrics(interaction: ButtonInteraction, queue: GuildQueue, track: Track): Promise<unknown> {
    await interaction.deferUpdate();
    const result = await findLyrics(track.title, track.author || "", { durationMs: track.durationMS, preferSynced: true });
    if (!result) {
      return interaction.followUp({
        content: `🎤 ${i18n.__mf("player.lyricsNotFound", { title: safeText(track.title, 80) })}`,
        flags: MessageFlags.Ephemeral
      });
    }
    if (canGoLive(result, track) && currentTrackOf(queue)?.id === track.id) {
      try {
        return await openLiveLyrics(interaction, { queue, track, result, via: "followUp", ephemeral: false });
      } catch (error) {
        console.warn("[PlayerPanel] Live lyrics failed, showing static lyrics:", (error as Error)?.message ?? error);
      }
    }
    const container = new ContainerBuilder()
      .setAccentColor(DEFAULT_ACCENT)
      .addTextDisplayComponents((t) => t.setContent(`### 🎤 ${safeText(result.title, 80)} — ${safeText(result.artist, 60)}`))
      .addTextDisplayComponents((t) => t.setContent(truncate(result.text, 3700)))
      .addTextDisplayComponents((t) => t.setContent(`-# ${i18n.__mf("lyricsCmd.source", { source: result.source })}`))
      .addTextDisplayComponents((t) =>
        t.setContent(`-# ${i18n.__mf("common.poweredBy", { provider: `[${SPOTIFY_PROVIDER_HOST}](${SPOTIFY_PROVIDER_URL})` })}`)
      );
    return interaction.followUp({ components: [container], flags: V2 | MessageFlags.Ephemeral } as any);
  }

  private async saveToDm(interaction: ButtonInteraction, track: Track): Promise<unknown> {
    const locale = await localeForInteraction(interaction);
    const card = runWithLocale(locale, () => {
      const container = new ContainerBuilder().setAccentColor(DEFAULT_ACCENT);
      const text = [
        `### 💾 ${isHttpUrl(track.url) ? `[${linkLabel(track.title, 90)}](${track.url})` : safeText(track.title, 90)}`,
        `${safeText(track.author, 60)} · \`${formatDuration(track.durationMS)}\``,
        `-# ${i18n.__mf("player.savedFrom", { guild: safeText(interaction.guild?.name, 60) })}`,
        `-# ${i18n.__mf("common.poweredBy", { provider: `[${SPOTIFY_PROVIDER_HOST}](${SPOTIFY_PROVIDER_URL})` })}`
      ].join("\n");
      if (isHttpUrl(track.thumbnail)) {
        container.addSectionComponents((s) =>
          s.addTextDisplayComponents((t) => t.setContent(text)).setThumbnailAccessory((th) => th.setURL(track.thumbnail))
        );
      } else {
        container.addTextDisplayComponents((t) => t.setContent(text));
      }
      return container;
    });

    try {
      await interaction.user.send({ components: [card], flags: V2 });
      return interaction.reply({ content: `📬 ${i18n.__("player.dmSent")}`, flags: MessageFlags.Ephemeral });
    } catch {
      return interaction.reply({
        components: [card.addTextDisplayComponents((t) => t.setContent(`-# ${i18n.__("player.dmClosed")}`))],
        flags: MessageFlags.Ephemeral | V2
      });
    }
  }
}

/** The panel's state chip for a radio session ("🎸 Rock radio", "🤖 AI DJ"), or null for plain autoplay. */
function radioLabel(session: RadioSession | undefined): string | null {
  if (!session) return null;
  if (session.kind === "ai") return `🤖 ${i18n.__("radio.panelAi")}`;
  if (session.kind === "station" && isStationId(session.label)) {
    return `${RADIO_STATIONS[session.label].emoji} ${i18n.__mf("radio.panelStation", { station: i18n.__(`radio.station.${session.label}`) })}`;
  }
  return `📻 ${i18n.__("radio.panelSong")}`;
}
