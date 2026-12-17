import { Schema, model } from "mongoose";

/**
 * A character a server's admins made with /character create. Built-in
 * characters are data (data/personas.ts), not documents.
 */
export interface ICustomCharacter {
  guildId: string;
  /** "x-<slug of the name>", unique per server (services/logic.ts customKey). */
  key: string;
  name: string;
  emoji: string;
  color: number;
  description: string;
  /** How the character talks; sent to Claude inside the module's safety rules. */
  persona: string;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

const customCharacterSchema = new Schema<ICustomCharacter>(
  {
    guildId: { type: String, required: true },
    key: { type: String, required: true },
    name: { type: String, required: true },
    emoji: { type: String, required: true },
    color: { type: Number, required: true },
    description: { type: String, required: true },
    persona: { type: String, required: true },
    createdBy: { type: String, required: true }
  },
  { timestamps: true, versionKey: false }
);
customCharacterSchema.index({ guildId: 1, key: 1 }, { unique: true });

export const CustomCharacter = model<ICustomCharacter>("CustomCharacter", customCharacterSchema, "customcharacters");
