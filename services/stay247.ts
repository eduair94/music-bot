import { GuildQueue } from "discord-player";
import { Client, Guild, TextChannel, VoiceBasedChannel } from "discord.js";
import { GuildSettings, IGuildSettings } from "../models/GuildSettings";
import { localeForGuild } from "../utils/guildLocale";
import { i18n, runWithLocale } from "../utils/i18n";
import { STAY247_SLOT, stay247Of, stay247Update } from "../utils/instance";
import { hasPremiumFeature } from "../utils/premiumCheck";
import { trialOverNotice } from "../utils/upsell";
import { DatabaseService } from "./database";
import { DiscordPlayerService, QueueMetadata } from "./discordPlayer";
import { GuildSettingsService } from "./guildSettings";
import { enabledInTrial, stay247Trial } from "./growth/stay247Trial";

const SWEEP_MS = 15 * 60 * 1000;

/**
 * 24/7 mode: the bot stays in its voice channel when the queue ends or the
 * channel empties, and rejoins that channel after a restart. It runs on the
 * entitlement of the member who turned it on (Founder, or an active vote),
 * or on the server's free first day (growth/stay247Trial); a periodic sweep
 * turns it off when that runs out.
 *
 * Each fleet instance keeps its own 24/7 state (utils/instance.ts
 * stay247Of), so a secondary never rejoins the primary's channel.
 */
export class Stay247Service {
  private static instance: Stay247Service;
  private client: Client | null = null;

  public static getInstance(): Stay247Service {
    if (!this.instance) this.instance = new Stay247Service();
    return this.instance;
  }

  public async start(client: Client): Promise<void> {
    this.client = client;
    await this.restoreAll().catch((error) => console.error("[24/7] Restore failed:", error));
    setInterval(() => void this.sweep().catch((error) => console.error("[24/7] Sweep failed:", error)), SWEEP_MS).unref();
  }

  /** Apply or lift 24/7 on a live queue. */
  public applyToQueue(queue: GuildQueue, enabled: boolean, leaveTimeoutSec = 300, autoLeaveEmpty = true): void {
    const metadata = (queue.metadata || {}) as QueueMetadata;
    metadata.stay247 = enabled;
    queue.metadata = metadata;
    const options = queue.options as any;
    options.leaveOnEmpty = !enabled && autoLeaveEmpty;
    options.leaveOnEnd = !enabled;
    options.leaveOnStop = !enabled;
    options.leaveOnEmptyCooldown = leaveTimeoutSec * 1000;
    options.leaveOnEndCooldown = leaveTimeoutSec * 1000;
  }

  /** Create (or reuse) a queue connected to `voice`, with 24/7 applied. */
  private async connect(guild: Guild, voice: VoiceBasedChannel, text: TextChannel | null): Promise<GuildQueue | null> {
    const player = DiscordPlayerService.getInstance().getPlayer();
    if (!player) return null;
    let queue = player.nodes.get(guild.id);
    if (!queue) {
      const settings = await GuildSettingsService.getInstance().getSettings(guild.id);
      const metadata: QueueMetadata = { channel: text ?? undefined, stay247: true, autoplay: Boolean(settings.autoplay) };
      queue = player.nodes.create(guild, {
        metadata,
        leaveOnEmpty: false,
        leaveOnEnd: false,
        leaveOnStop: false,
        pauseOnEmpty: true,
        selfDeaf: true,
        volume: Math.min(settings.maxVolume ?? 100, settings.defaultVolume ?? 80),
        bufferingTimeout: 3_000,
        connectionTimeout: 120_000
      });
    } else if (text) {
      // A session with no text channel (restored, or started from the dashboard) shows its player where /247 was used.
      const metadata = (queue.metadata || {}) as QueueMetadata;
      metadata.channel ??= text;
      queue.metadata = metadata;
    }
    this.applyToQueue(queue, true);
    if (!queue.connection) await queue.connect(voice, { deaf: true });
    return queue;
  }

  public async enable(guild: Guild, voice: VoiceBasedChannel, text: TextChannel | null, userId: string): Promise<void> {
    await GuildSettingsService.getInstance().updateSettings(
      guild.id,
      stay247Update({
        enabled: true,
        voiceChannelId: voice.id,
        textChannelId: text?.id ?? null,
        enabledBy: userId,
        enabledAt: new Date()
      })
    );
    await this.connect(guild, voice, text);
  }

  public async disable(guild: Guild): Promise<void> {
    const service = GuildSettingsService.getInstance();
    const settings = await service.getSettings(guild.id);
    await service.updateSettings(
      guild.id,
      stay247Update({ enabled: false, voiceChannelId: null, textChannelId: null, enabledBy: null, enabledAt: null })
    );
    const queue = DiscordPlayerService.getInstance().getQueue(guild.id);
    if (!queue) return;
    this.applyToQueue(queue, false, settings.autoLeaveTimeout ?? 300, settings.autoLeaveEmpty ?? true);
    // Nothing playing and nobody waiting: leave now instead of idling forever.
    if (!queue.currentTrack && queue.tracks.size === 0) queue.delete();
  }

  /** Whether 24/7 may stay on in `guildId`: the server's free first day, or its enabler's entitlement. */
  private async entitled(guildId: string, userId: string | null | undefined): Promise<boolean> {
    if ((await stay247Trial(guildId))?.active) return true;
    if (!userId) return false;
    try {
      return await hasPremiumFeature(userId, "stay_24_7");
    } catch {
      // Patreon/DB hiccup: don't kick a paying server out over a transient error.
      return true;
    }
  }

  /** Servers where this instance has 24/7 on. */
  private async stay247Guilds(): Promise<IGuildSettings[]> {
    if (STAY247_SLOT === 1) return GuildSettingsService.getInstance().getStay247Guilds();
    if (!DatabaseService.getInstance().isConnected()) return [];
    try {
      return (await GuildSettings.find({ [`fleet.stay247.${STAY247_SLOT}.enabled`]: true }).lean()) as IGuildSettings[];
    } catch (error) {
      console.error("[24/7] Error fetching 24/7 guilds:", error);
      return [];
    }
  }

  private async restoreAll(): Promise<void> {
    if (!this.client) return;
    const guilds = await this.stay247Guilds();
    let restored = 0;
    for (const settings of guilds) {
      const guild = this.client.guilds.cache.get(settings.guildId);
      const stay = stay247Of(settings);
      if (!guild || !stay?.voiceChannelId) continue;
      if (!(await this.entitled(guild.id, stay.enabledBy))) {
        await this.turnOffLost(guild, stay);
        continue;
      }
      const voice = guild.channels.cache.get(stay.voiceChannelId);
      if (!voice || !voice.isVoiceBased()) continue;
      const textRaw = stay.textChannelId ? guild.channels.cache.get(stay.textChannelId) : null;
      const text = textRaw?.isTextBased() ? (textRaw as TextChannel) : null;
      try {
        await this.connect(guild, voice, text);
        restored++;
      } catch (error) {
        console.warn(`[24/7] Could not rejoin ${guild.name}:`, (error as Error)?.message ?? error);
      }
      // Stagger voice joins so a restart doesn't burst the gateway.
      await new Promise((r) => setTimeout(r, 1500));
    }
    if (guilds.length) console.log(`[24/7] ✅ Rejoined ${restored}/${guilds.length} servers`);
  }

  private async sweep(): Promise<void> {
    if (!this.client) return;
    const guilds = await this.stay247Guilds();
    for (const settings of guilds) {
      const guild = this.client.guilds.cache.get(settings.guildId);
      if (!guild) continue;
      const stay = stay247Of(settings);
      if (!(await this.entitled(guild.id, stay?.enabledBy))) {
        await this.turnOffLost(guild, stay);
      }
    }
  }

  private async turnOffLost(guild: Guild, stay: { textChannelId?: string | null; enabledAt?: Date | null } | null | undefined): Promise<void> {
    const textChannelId = stay?.textChannelId;
    const queue = DiscordPlayerService.getInstance().getQueue(guild.id);
    const playingMs = (queue && DiscordPlayerService.getInstance().openTrackPlayedMs(queue)) ?? 0;
    await this.disable(guild);
    console.log(`[24/7] Turned off in ${guild.name}: entitlement ended`);
    const channel = textChannelId ? guild.channels.cache.get(textChannelId) : null;
    if (channel && channel.isTextBased() && "send" in channel) {
      const locale = await localeForGuild(guild);
      // The server's whole playtime is its first day's: only a first join has a trial.
      // The song on now is not in it yet, and a station can be on all day.
      const trialOver = enabledInTrial(await stay247Trial(guild.id), stay?.enabledAt);
      const { totalPlaytime = 0 } = await GuildSettingsService.getInstance().getSettings(guild.id);
      const notice = runWithLocale(locale, () => (trialOver ? trialOverNotice(totalPlaytime + playingMs / 1000) : { content: `🌙 ${i18n.__("stay247.lost")}` }));
      await channel.send({ ...notice, allowedMentions: { parse: [] } }).catch(() => undefined);
    }
  }
}
