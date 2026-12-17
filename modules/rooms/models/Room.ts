import { model, models, Schema, type Model } from "mongoose";

/**
 * Temporary voice rooms: a server's "Join to create" setup (RoomConfig) and
 * each room made from it (Room). Rooms are tracked here so a restart can
 * delete the ones that emptied meanwhile (services/rooms.ts), and so /room
 * knows who owns which channel.
 */

export interface IRoomConfig {
  guildId: string;
  /** The voice channel members join to get a room. */
  hubChannelId: string;
  /** Where rooms go; null = the hub's own category. */
  categoryId: string | null;
  /** Room name, `{user}` = the owner's name; null = the default in the server's language. */
  nameTemplate: string | null;
  /** New rooms' user limit (0 = none). */
  userLimit: number;
  enabled: boolean;
}

const roomConfigSchema = new Schema<IRoomConfig>(
  {
    guildId: { type: String, required: true, unique: true },
    hubChannelId: { type: String, required: true },
    categoryId: { type: String, default: null },
    nameTemplate: { type: String, default: null },
    userLimit: { type: Number, default: 0 },
    enabled: { type: Boolean, default: true }
  },
  { timestamps: true, collection: "roomconfigs" }
);

export const RoomConfig: Model<IRoomConfig> =
  (models.RoomConfig as Model<IRoomConfig>) || model<IRoomConfig>("RoomConfig", roomConfigSchema);

export interface IRoom {
  guildId: string;
  channelId: string;
  ownerId: string;
  /** The Bypass application that created it. */
  botId: string;
  locked: boolean;
  hidden: boolean;
  /** Let in by the owner: they see and join it even when it's locked or hidden. */
  permitted: string[];
  /** Kicked by the owner: they can't join again. */
  blocked: string[];
  createdAt: Date;
}

const roomSchema = new Schema<IRoom>(
  {
    guildId: { type: String, required: true },
    channelId: { type: String, required: true, unique: true },
    ownerId: { type: String, required: true },
    botId: { type: String, required: true },
    locked: { type: Boolean, default: false },
    hidden: { type: Boolean, default: false },
    permitted: { type: [String], default: [] },
    blocked: { type: [String], default: [] }
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: "temprooms" }
);

// A member's live room (the hub moves them back into it) and the startup cleanup per server.
roomSchema.index({ guildId: 1, ownerId: 1 });

// "TempRoom": a name no other feature would pick for an unrelated model.
export const Room: Model<IRoom> = (models.TempRoom as Model<IRoom>) || model<IRoom>("TempRoom", roomSchema);
