import { CharacterMemory, type ICharacterMemory, type IMemoryTurn, MEMORY_TTL_DAYS } from "../models/CharacterMemory";
import { appendTurns, clip, NOTES_MAX } from "./logic";

/** Short-term memory per member × character × server (models/CharacterMemory.ts). */

export interface Memory {
  turns: IMemoryTurn[];
  notes: string;
}

const EMPTY: Memory = { turns: [], notes: "" };

export async function loadMemory(guildId: string, userId: string, characterKey: string): Promise<Memory> {
  const doc = await CharacterMemory.findOne({ guildId, userId, characterKey }).lean<ICharacterMemory>().exec();
  return doc ? { turns: doc.turns ?? [], notes: doc.notes ?? "" } : EMPTY;
}

/** Store one exchange and the character's rewritten notes; the clock to forget restarts. */
export async function saveExchange(
  guildId: string,
  userId: string,
  characterKey: string,
  previous: Memory,
  exchange: { message: string; reply: string; notes: string }
): Promise<void> {
  await CharacterMemory.updateOne(
    { guildId, userId, characterKey },
    {
      $set: {
        turns: appendTurns(previous.turns, exchange.message, exchange.reply),
        notes: clip(exchange.notes, NOTES_MAX),
        expiresAt: new Date(Date.now() + MEMORY_TTL_DAYS * 86_400_000)
      }
    },
    { upsert: true }
  ).exec();
}

/** /character forget: one character's memory of the member, or all of them in this server. Returns how many were erased. */
export async function forgetMemory(guildId: string, userId: string, characterKey?: string): Promise<number> {
  const { deletedCount } = await CharacterMemory.deleteMany({ guildId, userId, ...(characterKey ? { characterKey } : {}) }).exec();
  return deletedCount ?? 0;
}
