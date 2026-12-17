import { Document, Schema, model } from "mongoose";
import { NEW_SERVER_AUTOPLAY } from "../shared/newServerDefaults";
import { DEFAULT_MAX_QUEUE_SIZE, MAX_QUEUE_SIZE_SETTING } from "../shared/queueLimits";
import type { IGuildSettings as IGuildSettingsBase } from "../shared/types";

/**
 * Guild Settings Interface
 * 
 * Extends the shared interface with Mongoose Document type.
 */
export interface IGuildSettings extends IGuildSettingsBase {}
export interface IGuildSettingsDocument extends IGuildSettings, Document {}

const guildSettingsSchema = new Schema<IGuildSettings>(
  {
    guildId: { 
      type: String, 
      required: true, 
      unique: true, 
      index: true 
    },
    
    // Channel Restrictions
    allowedVoiceChannels: { 
      type: [String], 
      default: [] // Empty = all channels allowed
    },
    allowedTextChannels: { 
      type: [String], 
      default: [] // Empty = all channels allowed
    },
    logChannelId: {
      type: String,
      default: null // null = try to find "bot-commands" channel, if not found don't log
    },
    
    // Role Permissions
    djRoleId: { 
      type: String, 
      default: null 
    },
    adminRoleId: { 
      type: String, 
      default: null 
    },
    
    // Playback Settings
    defaultVolume: { 
      type: Number, 
      default: 80, 
      min: 0, 
      max: 100 
    },
    maxVolume: { 
      type: Number, 
      default: 100, 
      min: 0, 
      max: 100 
    },
    maxQueueSize: {
      type: Number,
      default: DEFAULT_MAX_QUEUE_SIZE,
      min: 1,
      max: MAX_QUEUE_SIZE_SETTING
    },
    maxSongDuration: { 
      type: Number, 
      default: 0, // 0 = unlimited
      min: 0 
    },
    
    // Behavior Settings
    announceNowPlaying: { 
      type: Boolean, 
      default: true 
    },
    // Party mode: a vote on the next song for every song (services/partyVote.ts)
    partyMode: {
      type: Boolean,
      default: false
    },
    partyLiveSeconds: {
      type: Number,
      min: 30,
      max: 600
    },
    // "Did you know?" tips on the 3rd song (services/tips)
    tips: {
      type: Boolean,
      default: true
    },
    // Level-up posts in the music channel (services/levels/announce.ts)
    levelUps: {
      type: Boolean,
      default: true
    },
    // Pinned player channel: the panel lives there, edited in place (/settings player); null = follow the session
    playerChannelId: {
      type: String,
      default: null
    },
    // Fade in/out between songs, in seconds (services/crossfade); 0 = off
    crossfadeSeconds: {
      type: Number,
      default: 0,
      min: 0,
      max: 12
    },
    autoLeaveEmpty: { 
      type: Boolean, 
      default: true 
    },
    autoLeaveTimeout: { 
      type: Number, 
      default: 300, // 5 minutes
      min: 30, 
      max: 3600 
    },
    preventDuplicates: { 
      type: Boolean, 
      default: false 
    },
    voteSkipPercentage: { 
      type: Number, 
      default: 50, 
      min: 0, 
      max: 100 
    },
    autoplay: {
      type: Boolean,
      default: NEW_SERVER_AUTOPLAY
    },
    // Stored with every document since the queue limit default became 500
    // (and on older ones once GuildSettingsService.migrateQueueLimit looked at
    // them): from then on the document's maxQueueSize is a choice, never the
    // old default.
    queueLimitMigrated: {
      type: Boolean,
      default: true
    },
    stay247: {
      enabled: { type: Boolean, default: false },
      voiceChannelId: { type: String, default: null },
      textChannelId: { type: String, default: null },
      enabledBy: { type: String, default: null },
      enabledAt: { type: Date, default: null }
    },

    // Multi-bot fleet, keyed by instance number ("2", "3", …):
    // bindings pins an instance to a voice channel; stay247 holds the 24/7
    // state of instances 2+ (instance 1 keeps the top-level stay247).
    fleet: {
      bindings: { type: Schema.Types.Mixed, default: {} },
      stay247: { type: Schema.Types.Mixed, default: {} }
    },

    // Premium Features
    premium: {
      enabled: { 
        type: Boolean, 
        default: false 
      },
      tier: { 
        type: String, 
        enum: ["free", "basic", "pro", "enterprise"], 
        default: "free" 
      },
      expiresAt: { 
        type: Date, 
        default: null 
      },
      maxConcurrentListeners: { 
        type: Number, 
        default: 0 // 0 = unlimited
      },
      customBranding: { 
        type: Boolean, 
        default: false 
      },
      prioritySupport: { 
        type: Boolean, 
        default: false 
      },
      analytics: { 
        type: Boolean, 
        default: false 
      }
    },
    
    // Blacklist
    blacklistedUsers: { 
      type: [String], 
      default: [] 
    },
    blacklistedSongs: { 
      type: [String], 
      default: [] 
    },
    blacklistedAuthors: {
      type: [String],
      default: []
    },
    blacklistedTitles: {
      type: [String],
      default: []
    },
    disabledCommands: {
      type: [String],
      default: []
    },
    disabledModules: {
      type: [String],
      default: []
    },
    permissions: {
      type: Object,
      default: {}
    },
    // Rule per action group (shared/permissions.ts); null = derived from djRoleId.
    permissionConfig: {
      type: Schema.Types.Mixed,
      default: null
    },
    // Last quick setup and its undo snapshot (shared/quickSetup.ts); null until one ran.
    quickSetup: {
      type: Schema.Types.Mixed,
      default: null
    },
    prefixes: {
      type: [String],
      default: ["!"]
    },
    mappings: {
      type: Object,
      default: {}
    },
    
    // Customization
    language: { 
      type: String, 
      default: "auto" 
    },
    embedColor: { 
      type: String, 
      default: "#F8AA2A" 
    },
    
    // Analytics
    totalSongsPlayed: { 
      type: Number, 
      default: 0 
    },
    totalPlaytime: { 
      type: Number, 
      default: 0 
    }
  },
  {
    timestamps: true, // Automatically manage createdAt and updatedAt
  }
);

// Indexes for faster queries
guildSettingsSchema.index({ "premium.enabled": 1, "premium.tier": 1 });
guildSettingsSchema.index({ "premium.expiresAt": 1 });
guildSettingsSchema.index({ "stay247.enabled": 1 });

export const GuildSettings = model<IGuildSettings>("GuildSettings", guildSettingsSchema);
