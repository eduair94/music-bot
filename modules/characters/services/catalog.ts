import { i18n } from "../../../utils/i18n";
import { TtlCache } from "../../../utils/ttlCache";
import { BUILTIN_PERSONAS } from "../data/personas";
import { CharacterMemory } from "../models/CharacterMemory";
import { CustomCharacter, type ICustomCharacter } from "../models/CustomCharacter";
import { type CharacterProfile, type CleanCharacter, cleanLine, customKey } from "./logic";

/**
 * Where characters come from: the built-in personas (data/personas.ts) and
 * each server's custom ones (Mongo `customcharacters`). Custom lists are
 * cached for a minute because /talk autocomplete reads them on every
 * keystroke; every write clears its server's entry.
 */

/** The built-in characters, described in the current language (`characters.builtin.<id>`). */
export function builtinCharacters(): CharacterProfile[] {
  return BUILTIN_PERSONAS.map((p) => ({
    key: p.id,
    name: p.name,
    emoji: p.emoji,
    color: p.color,
    description: i18n.__(`characters.builtin.${p.id}`),
    persona: p.persona,
    builtin: true
  }));
}

function fromDocument(doc: ICustomCharacter): CharacterProfile {
  return {
    key: doc.key,
    name: doc.name,
    emoji: doc.emoji,
    color: doc.color,
    description: doc.description,
    persona: doc.persona,
    builtin: false,
    createdBy: doc.createdBy
  };
}

const customCache = new TtlCache<CharacterProfile[]>(60_000, 1000);

export function customCharacters(guildId: string): Promise<CharacterProfile[]> {
  return customCache.remember(guildId, async () => {
    const docs = await CustomCharacter.find({ guildId }).sort({ name: 1 }).lean<ICustomCharacter[]>().exec();
    return docs.map(fromDocument);
  });
}

/** Every character a server can talk to: built-ins first, then its own. */
export async function allCharacters(guildId: string): Promise<CharacterProfile[]> {
  return [...builtinCharacters(), ...(await customCharacters(guildId))];
}

/**
 * Pure: the character an option value names. Autocomplete sends the key;
 * someone who typed instead of picking sends a name, matched without case.
 */
export function pickCharacter(characters: readonly CharacterProfile[], input: string): CharacterProfile | null {
  const text = cleanLine(input);
  if (!text) return null;
  const lower = text.toLowerCase();
  return (
    characters.find((c) => c.key === text) ??
    characters.find((c) => c.name.toLowerCase() === lower) ??
    characters.find((c) => !c.builtin && c.key === customKey(text)) ??
    null
  );
}

export async function findCharacter(guildId: string, input: string): Promise<CharacterProfile | null> {
  return pickCharacter(await allCharacters(guildId), input);
}

/** Pure: up to 25 autocomplete choices whose name holds the typed text. */
export function characterChoices(characters: readonly CharacterProfile[], typed: string, onlyCustom = false): Array<{ name: string; value: string }> {
  const query = typed.trim().toLowerCase();
  return characters
    .filter((c) => (!onlyCustom || !c.builtin) && (!query || c.name.toLowerCase().includes(query) || c.description.toLowerCase().includes(query)))
    .slice(0, 25)
    .map((c) => ({ name: `${c.emoji} ${c.name} · ${c.description}`.slice(0, 100), value: c.key }));
}

export type SaveResult = { ok: true; character: CharacterProfile } | { ok: false; reason: "limit" | "taken" | "missing" };

export async function createCustomCharacter(guildId: string, value: CleanCharacter, createdBy: string, limit: number): Promise<SaveResult> {
  if (BUILTIN_PERSONAS.some((p) => p.name.toLowerCase() === value.name.toLowerCase())) return { ok: false, reason: "taken" };
  const count = await CustomCharacter.countDocuments({ guildId }).exec();
  if (count >= limit) return { ok: false, reason: "limit" };
  try {
    const doc = await CustomCharacter.create({ guildId, ...value, createdBy });
    customCache.delete(guildId);
    return { ok: true, character: fromDocument(doc.toObject()) };
  } catch (error) {
    if ((error as { code?: number })?.code === 11000) return { ok: false, reason: "taken" };
    throw error;
  }
}

/**
 * Edit a custom character. A new name means a new key: memories move along
 * with it, so members keep their history with the character.
 */
export async function updateCustomCharacter(guildId: string, key: string, value: CleanCharacter): Promise<SaveResult> {
  if (value.key !== key && BUILTIN_PERSONAS.some((p) => p.name.toLowerCase() === value.name.toLowerCase())) return { ok: false, reason: "taken" };
  try {
    const doc = await CustomCharacter.findOneAndUpdate({ guildId, key }, { $set: { ...value } }, { returnDocument: "after" }).lean<ICustomCharacter>().exec();
    if (!doc) return { ok: false, reason: "missing" };
    if (value.key !== key) await CharacterMemory.updateMany({ guildId, characterKey: key }, { $set: { characterKey: value.key } }).exec();
    customCache.delete(guildId);
    return { ok: true, character: fromDocument(doc) };
  } catch (error) {
    if ((error as { code?: number })?.code === 11000) return { ok: false, reason: "taken" };
    throw error;
  }
}

/** Delete a custom character and everything it remembered. */
export async function deleteCustomCharacter(guildId: string, key: string): Promise<boolean> {
  const { deletedCount } = await CustomCharacter.deleteOne({ guildId, key }).exec();
  customCache.delete(guildId);
  if (!deletedCount) return false;
  await CharacterMemory.deleteMany({ guildId, characterKey: key }).exec();
  return true;
}
