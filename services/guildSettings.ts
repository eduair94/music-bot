import { BotEvent } from "../models/BotEvent";
import { GuildSettings, IGuildSettings } from "../models/GuildSettings";
import { STORED_WITHOUT_KEY } from "../shared/newServerDefaults";
import { DEFAULT_MAX_QUEUE_SIZE, OLD_DEFAULT_MAX_QUEUE_SIZE } from "../shared/queueLimits";
import { DatabaseService } from "./database";
import { publishSettingsChanged, startSettingsInvalidation } from "./settingsBus";

/**
 * GuildSettingsService - Manages guild settings with caching
 * 
 * This service provides CRUD operations for guild settings
 * with an in-memory cache for fast access.
 */
export class GuildSettingsService {
  private static instance: GuildSettingsService;
  private cache: Map<string, IGuildSettings> = new Map();
  private cacheTimeout = 5 * 60 * 1000; // 5 minutes cache
  private readonly changeListeners = new Set<(guildId: string) => void>();

  private constructor() {}

  /**
   * Get the singleton instance
   */
  public static getInstance(): GuildSettingsService {
    if (!this.instance) {
      this.instance = new GuildSettingsService();
    }
    return this.instance;
  }

  /**
   * Get default settings for a guild (public: quick setup fills a stored
   * document's missing keys from it, so its snapshot never holds a null for a
   * setting that really has a default)
   */
  public getDefaultSettings(guildId: string): IGuildSettings {
    return {
      guildId,
      allowedVoiceChannels: [],
      allowedTextChannels: [],
      logChannelId: null,
      djRoleId: null,
      adminRoleId: null,
      defaultVolume: 80,
      maxVolume: 100,
      maxQueueSize: DEFAULT_MAX_QUEUE_SIZE,
      maxSongDuration: 0,
      announceNowPlaying: true,
      autoLeaveEmpty: true,
      autoLeaveTimeout: 300,
      preventDuplicates: false,
      voteSkipPercentage: 50,
      // Quick setup fills a stored document's missing keys from here. A server's
      // first stored settings get NEW_SERVER_AUTOPLAY from the schema instead.
      autoplay: STORED_WITHOUT_KEY.autoplay,
      stay247: { enabled: false, voiceChannelId: null, textChannelId: null, enabledBy: null, enabledAt: null },
      premium: {
        enabled: false,
        tier: "free",
        expiresAt: null,
        maxConcurrentListeners: 0,
        customBranding: false,
        prioritySupport: false,
        analytics: false,
      },
      blacklistedUsers: [],
      blacklistedSongs: [],
      permissionConfig: null,
      language: "auto",
      embedColor: "#F8AA2A",
      totalSongsPlayed: 0,
      totalPlaytime: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  }

  /**
   * Get settings for a guild (from cache, database, or defaults)
   */
  public async getSettings(guildId: string): Promise<IGuildSettings> {
    // Check cache first
    const cached = this.cache.get(guildId);
    if (cached) {
      return cached;
    }

    // Check database if connected
    if (DatabaseService.getInstance().isConnected()) {
      try {
        let settings = await GuildSettings.findOne({ guildId }).lean<IGuildSettings>();
        
        if (!settings) {
          // Create new settings document
          const newSettings = new GuildSettings({ guildId });
          await newSettings.save();
          settings = newSettings.toObject() as unknown as IGuildSettings;
        }

        // Cache the settings
        this.cache.set(guildId, settings);
        
        // Set cache expiry
        setTimeout(() => {
          this.cache.delete(guildId);
        }, this.cacheTimeout);

        return settings;
      } catch (error) {
        console.error(`[GuildSettings] Error fetching settings for ${guildId}:`, error);
      }
    }

    // Return defaults if no database or error.
    // Cache briefly only — once the DB recovers, real settings must win.
    const defaults = { ...this.getDefaultSettings(guildId), unread: true };
    this.cache.set(guildId, defaults);
    setTimeout(() => {
      if (this.cache.get(guildId) === defaults) {
        this.cache.delete(guildId);
      }
    }, 30 * 1000);
    return defaults;
  }

  /**
   * Hear that a server's settings changed: here, on the dashboard or in
   * another bot process. The new ones can already be read when it is called.
   */
  public onChange(listener: (guildId: string) => void): void {
    this.changeListeners.add(listener);
  }

  private changed(guildId: string): void {
    for (const listener of this.changeListeners) {
      try {
        listener(guildId);
      } catch (error) {
        console.error(`[GuildSettings] A change listener failed for ${guildId}:`, error);
      }
    }
  }

  /**
   * Update settings for a guild
   */
  public async updateSettings(
    guildId: string, 
    updates: Partial<IGuildSettings>
  ): Promise<IGuildSettings | null> {
    // Remove fields that shouldn't be updated directly
    delete (updates as any).guildId;
    delete (updates as any).createdAt;
    delete (updates as any).updatedAt;

    if (DatabaseService.getInstance().isConnected()) {
      try {
        const settings = await GuildSettings.findOneAndUpdate(
          { guildId },
          { $set: updates },
          { returnDocument: "after", upsert: true }
        ).lean();

        if (settings) {
          // Update cache
          this.cache.set(guildId, settings as IGuildSettings);
          publishSettingsChanged(guildId, Object.keys(updates));
          this.changed(guildId);
        }

        return settings as IGuildSettings;
      } catch (error) {
        console.error(`[GuildSettings] Error updating settings for ${guildId}:`, error);
        return null;
      }
    }

    // Update in-memory cache only if no database
    const cached = this.cache.get(guildId) || this.getDefaultSettings(guildId);
    const updated = { ...cached, ...updates, updatedAt: new Date() };
    this.cache.set(guildId, updated);
    this.changed(guildId);
    return updated;
  }

  /**
   * Check if a voice channel is allowed
   */
  public async isVoiceChannelAllowed(guildId: string, channelId: string): Promise<boolean> {
    const settings = await this.getSettings(guildId);
    // Empty array = all channels allowed
    if (settings.allowedVoiceChannels.length === 0) return true;
    return settings.allowedVoiceChannels.includes(channelId);
  }

  /**
   * Check if a text channel is allowed
   */
  public async isTextChannelAllowed(guildId: string, channelId: string): Promise<boolean> {
    const settings = await this.getSettings(guildId);
    // Empty array = all channels allowed
    if (settings.allowedTextChannels.length === 0) return true;
    return settings.allowedTextChannels.includes(channelId);
  }

  /**
   * Get the log channel ID for a guild
   * Returns the configured log channel, or null if none set
   */
  public async getLogChannelId(guildId: string): Promise<string | null> {
    const settings = await this.getSettings(guildId);
    return settings.logChannelId;
  }

  /**
   * Check if a user is blacklisted
   */
  public async isUserBlacklisted(guildId: string, userId: string): Promise<boolean> {
    const settings = await this.getSettings(guildId);
    return settings.blacklistedUsers.includes(userId);
  }

  // DJ and settings checks live in utils/permissions.ts (canUse), which
  // evaluates the server's rules from shared/permissions.ts.

  /**
   * Check if guild has premium feature
   */
  public async hasPremiumFeature(
    guildId: string, 
    feature: keyof IGuildSettings["premium"]
  ): Promise<boolean> {
    const settings = await this.getSettings(guildId);
    
    // Check if premium is enabled and not expired
    if (!settings.premium.enabled) return false;
    
    if (settings.premium.expiresAt && new Date() > settings.premium.expiresAt) {
      // Premium expired - disable it
      await this.updateSettings(guildId, {
        premium: { ...settings.premium, enabled: false }
      });
      return false;
    }

    // Check the specific feature
    const featureValue = settings.premium[feature];
    if (typeof featureValue === "boolean") {
      return featureValue;
    }
    
    return settings.premium.enabled;
  }

  /**
   * Increment song played counter
   */
  public async incrementSongPlayed(guildId: string): Promise<void> {
    if (DatabaseService.getInstance().isConnected()) {
      try {
        await GuildSettings.updateOne(
          { guildId },
          { $inc: { totalSongsPlayed: 1 } }
        );
        
        // Update cache
        const cached = this.cache.get(guildId);
        if (cached) {
          cached.totalSongsPlayed++;
        }
      } catch (error) {
        console.error(`[GuildSettings] Error incrementing song count:`, error);
      }
    }
  }

  /**
   * Add playtime to analytics
   */
  public async addPlaytime(guildId: string, seconds: number): Promise<void> {
    if (DatabaseService.getInstance().isConnected()) {
      try {
        await GuildSettings.updateOne(
          { guildId },
          { $inc: { totalPlaytime: seconds } }
        );
        
        // Update cache
        const cached = this.cache.get(guildId);
        if (cached) {
          cached.totalPlaytime += seconds;
        }
      } catch (error) {
        console.error(`[GuildSettings] Error adding playtime:`, error);
      }
    }
  }

  /**
   * Reset all settings to default for a guild
   */
  public async resetSettings(guildId: string): Promise<IGuildSettings> {
    const defaults = this.getDefaultSettings(guildId);
    
    if (DatabaseService.getInstance().isConnected()) {
      try {
        // Delete existing and create new with defaults
        await GuildSettings.deleteOne({ guildId });
        const newSettings = new GuildSettings({ guildId });
        await newSettings.save();
        const settings = newSettings.toObject() as unknown as IGuildSettings;
        
        // Update cache
        this.cache.set(guildId, settings);
        publishSettingsChanged(guildId, ["*"]);
        this.changed(guildId);
        return settings;
      } catch (error) {
        console.error(`[GuildSettings] Error resetting settings for ${guildId}:`, error);
      }
    }

    // Reset in-memory cache
    this.cache.set(guildId, defaults);
    this.changed(guildId);
    return defaults;
  }

  /**
   * Drop a server's cached settings whenever another process (the dashboard,
   * another bot instance) changes them. Call once Redis is reachable.
   */
  public async listenForChanges(): Promise<void> {
    await startSettingsInvalidation((guildId) => {
      this.clearCache(guildId);
      this.changed(guildId);
    });
  }

  /**
   * Clear cache for a guild
   */
  public clearCache(guildId?: string): void {
    if (guildId) {
      this.cache.delete(guildId);
    } else {
      this.cache.clear();
    }
  }

  /**
   * Get all premium guilds (for admin purposes)
   */
  public async getPremiumGuilds(): Promise<IGuildSettings[]> {
    if (!DatabaseService.getInstance().isConnected()) {
      return [];
    }

    try {
      const guilds = await GuildSettings.find({
        "premium.enabled": true
      }).lean();
      return guilds as IGuildSettings[];
    } catch (error) {
      console.error("[GuildSettings] Error fetching premium guilds:", error);
      return [];
    }
  }

  /**
   * Guilds with 24/7 mode on (rejoined on startup).
   */
  public async getStay247Guilds(): Promise<IGuildSettings[]> {
    if (!DatabaseService.getInstance().isConnected()) {
      return [];
    }

    try {
      const guilds = await GuildSettings.find({ "stay247.enabled": true }).lean();
      return guilds as IGuildSettings[];
    } catch (error) {
      console.error("[GuildSettings] Error fetching 24/7 guilds:", error);
      return [];
    }
  }

  /**
   * One-time migration: before 2026-11 the stored language was never applied,
   * and every new guild was saved with "en". Those guilds now follow each
   * user's Discord language instead. Idempotent.
   */
  public async migrateUnusedLanguage(): Promise<number> {
    if (!DatabaseService.getInstance().isConnected()) return 0;
    try {
      const res = await GuildSettings.updateMany(
        // Only documents created before "auto" existed; the flag stops a later,
        // deliberate choice of English from being flipped on the next boot.
        { language: "en", languageMigrated: { $ne: true }, createdAt: { $lt: new Date("2026-11-27T00:00:00Z") } },
        { $set: { language: "auto", languageMigrated: true } },
        { strict: false }
      );
      this.cache.clear();
      return res.modifiedCount ?? 0;
    } catch (error) {
      console.error("[GuildSettings] Language migration failed:", error);
      return 0;
    }
  }

  /**
   * One-time migration: documents stored before `autoplay` was saved with
   * every new server have no key, which the bot reads as off. Writing that
   * `false` keeps them off now that a new document starts with autoplay on
   * (NEW_SERVER_AUTOPLAY): the dashboard fills a missing key from the schema
   * default. Idempotent.
   */
  public async migrateMissingAutoplay(): Promise<number> {
    if (!DatabaseService.getInstance().isConnected()) return 0;
    try {
      const res = await GuildSettings.updateMany({ autoplay: { $exists: false } }, { $set: { autoplay: false } });
      this.cache.clear();
      return res.modifiedCount ?? 0;
    } catch (error) {
      console.error("[GuildSettings] Autoplay migration failed:", error);
      return 0;
    }
  }

  /**
   * One-time migration: the queue limit default went from 100 to 500
   * (shared/queueLimits.ts). Documents stored before it hold 100 whether or
   * not anybody chose it, so they move to the new default unless the server
   * changed its limit by hand: from the dashboard (guildauditlogs) or with
   * /settings queue (botevents, kept 90 days). Then every older document gets
   * the `queueLimitMigrated` mark new ones are stored with, so a 100 set
   * later is never moved. Returns how many servers moved; nothing changes
   * when it cannot tell who set a limit.
   */
  public async migrateQueueLimit(): Promise<number> {
    if (!DatabaseService.getInstance().isConnected()) return 0;
    try {
      const [fromDashboard, fromSlash] = await Promise.all([
        GuildSettings.db.collection("guildauditlogs").distinct("guildId", { summary: /maxQueueSize/ }),
        BotEvent.distinct("guildId", { kind: "command", command: "settings", subcommand: "queue" })
      ]);
      const chosen = [...new Set([...fromDashboard, ...fromSlash].map(String))];
      const untouched = { queueLimitMigrated: { $exists: false } };
      const toMove = { ...untouched, maxQueueSize: OLD_DEFAULT_MAX_QUEUE_SIZE, guildId: { $nin: chosen } };
      const guildIds = (await GuildSettings.distinct("guildId", toMove)).map(String);
      const moved = guildIds.length
        ? await GuildSettings.updateMany(
            { ...toMove, guildId: { $in: guildIds } },
            { $set: { maxQueueSize: DEFAULT_MAX_QUEUE_SIZE, queueLimitMigrated: true } }
          )
        : { modifiedCount: 0 };
      await GuildSettings.updateMany(untouched, { $set: { queueLimitMigrated: true } });
      this.cache.clear();
      // Fleet instances and private bots cache settings for 5 minutes: tell them, as a dashboard change does.
      for (const guildId of guildIds) publishSettingsChanged(guildId, ["maxQueueSize"]);
      return moved.modifiedCount ?? 0;
    } catch (error) {
      console.error("[GuildSettings] Queue limit migration failed:", error);
      return 0;
    }
  }
}

// Export singleton getter for convenience
export function useGuildSettings(): GuildSettingsService {
  return GuildSettingsService.getInstance();
}
