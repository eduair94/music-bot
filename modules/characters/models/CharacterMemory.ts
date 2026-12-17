import { Schema, model } from "mongoose";

/**
 * What one character remembers of one member in one server: the last few
 * messages and a rolling summary the character rewrites on every reply
 * (services/logic.ts appendTurns, services/chat.ts). Bounded by design and
 * erased by /character forget, by deleting the character, or after
 * MEMORY_TTL_DAYS without a message.
 */
export interface IMemoryTurn {
  role: "user" | "character";
  text: string;
}

export interface ICharacterMemory {
  guildId: string;
  userId: string;
  characterKey: string;
  turns: IMemoryTurn[];
  notes: string;
  expiresAt: Date;
}

export const MEMORY_TTL_DAYS = 30;

const characterMemorySchema = new Schema<ICharacterMemory>(
  {
    guildId: { type: String, required: true },
    userId: { type: String, required: true },
    characterKey: { type: String, required: true },
    turns: {
      type: [{ _id: false, role: { type: String, enum: ["user", "character"], required: true }, text: { type: String, required: true } }],
      default: []
    },
    notes: { type: String, default: "" },
    expiresAt: { type: Date, required: true, expires: 0 }
  },
  { versionKey: false }
);
characterMemorySchema.index({ guildId: 1, userId: 1, characterKey: 1 }, { unique: true });
characterMemorySchema.index({ guildId: 1, characterKey: 1 });

export const CharacterMemory = model<ICharacterMemory>("CharacterMemory", characterMemorySchema, "charactermemories");
