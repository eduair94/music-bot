import type { IMemoryTurn } from "../models/CharacterMemory";

/**
 * Pure rules of the characters module: validation of custom characters,
 * memory bounds, avatars and limits. No Discord, Mongo or network here, so
 * all of it is unit tested (tests/unit/modules/characters/).
 */

/** A character as the rest of the module sees it, built-in or made by a server. */
export interface CharacterProfile {
  key: string;
  name: string;
  emoji: string;
  color: number;
  description: string;
  persona: string;
  builtin: boolean;
  createdBy?: string;
}

// ── Custom character input ───────────────────────────────────────────────

export const NAME_MIN = 2;
export const NAME_MAX = 32;
export const DESCRIPTION_MIN = 3;
export const DESCRIPTION_MAX = 100;
export const PERSONA_MIN = 20;
export const PERSONA_MAX = 1000;
export const DEFAULT_EMOJI = "🎭";
/** Colours handed out when a custom character names none (picked by its key). */
export const PALETTE = [0xf43f5e, 0xf97316, 0xeab308, 0x22c55e, 0x14b8a6, 0x3b82f6, 0xa855f7, 0xec4899] as const;

export type CharacterField = "name" | "emoji" | "color" | "description" | "persona";
export type InputProblem =
  | { field: "name"; reason: "length" | "characters" | "reserved" }
  | { field: "emoji"; reason: "invalid" }
  | { field: "color"; reason: "invalid" }
  | { field: "description" | "persona"; reason: "length" };

export interface CharacterInput {
  name: string;
  emoji?: string;
  color?: string;
  description: string;
  persona: string;
}

export interface CleanCharacter {
  key: string;
  name: string;
  emoji: string;
  color: number;
  description: string;
  persona: string;
}

/**
 * Words a character name may not hold: Discord refuses webhook names with
 * "discord" or "clyde", mass mentions must not appear, and a character must
 * not pass itself off as the bot.
 */
const RESERVED_NAME = /discord|clyde|\b(?:everyone|here|bypass|system|admin|moderator)\b/i;

/** Collapse whitespace; drop control and zero-width characters. */
export function cleanLine(text: string): string {
  return text
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u206f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Multi-line text with at most one blank line in a row and no control characters. */
export function cleanBlock(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u206f]/g, " ")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** "Ziggy Starlight!" → "x-ziggy-starlight". Names in other scripts get a stable hash instead of an empty slug. */
export function customKey(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 28)
    .replace(/-+$/g, "");
  return `x-${slug || hashBase36(name.toLowerCase())}`;
}

function hashBase36(text: string): string {
  let h = 2166136261;
  for (const ch of text) {
    h ^= ch.codePointAt(0)!;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(36);
}

const SINGLE_EMOJI =
  /^(?:\p{Regional_Indicator}{2}|[#*0-9]\ufe0f?\u20e3|\p{Extended_Pictographic}\ufe0f?\p{Emoji_Modifier}?(?:\u200d\p{Extended_Pictographic}\ufe0f?\p{Emoji_Modifier}?)*)$/u;

/** One Unicode emoji (a flag, keycap or ZWJ sequence counts as one). Custom server emoji are not allowed: avatars are drawn from Twemoji. */
export function isSingleEmoji(text: string): boolean {
  return text.length <= 24 && SINGLE_EMOJI.test(text);
}

/** "#1db954", "1DB954" or "#fff" → 0x1db954; null when it isn't a hex colour. */
export function parseColor(text: string): number | null {
  const hex = text.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(hex)) return parseInt(hex.split("").map((c) => c + c).join(""), 16);
  if (/^[0-9a-f]{6}$/i.test(hex)) return parseInt(hex, 16);
  return null;
}

export function colorHex(color: number): string {
  return `#${color.toString(16).padStart(6, "0")}`;
}

/** The palette colour for a key, so a character without a colour keeps the same one. */
export function defaultColor(key: string): number {
  return PALETTE[parseInt(hashBase36(key), 36) % PALETTE.length];
}

/** A custom character's fields cleaned and checked; the problems when they don't pass. */
export function validateCharacter(input: CharacterInput): { ok: true; value: CleanCharacter } | { ok: false; problems: InputProblem[] } {
  const problems: InputProblem[] = [];
  const name = cleanLine(input.name);
  if (name.length < NAME_MIN || name.length > NAME_MAX) problems.push({ field: "name", reason: "length" });
  else if (/[@#:`*_~|<>\\]/.test(name)) problems.push({ field: "name", reason: "characters" });
  else if (RESERVED_NAME.test(name)) problems.push({ field: "name", reason: "reserved" });

  const emojiText = cleanLine(input.emoji ?? "");
  if (emojiText && !isSingleEmoji(emojiText)) problems.push({ field: "emoji", reason: "invalid" });

  const colorText = cleanLine(input.color ?? "");
  const parsedColor = colorText ? parseColor(colorText) : null;
  if (colorText && parsedColor === null) problems.push({ field: "color", reason: "invalid" });

  const description = cleanLine(input.description);
  if (description.length < DESCRIPTION_MIN || description.length > DESCRIPTION_MAX) problems.push({ field: "description", reason: "length" });

  const persona = cleanBlock(input.persona);
  if (persona.length < PERSONA_MIN || persona.length > PERSONA_MAX) problems.push({ field: "persona", reason: "length" });

  if (problems.length) return { ok: false, problems };
  const key = customKey(name);
  return {
    ok: true,
    value: { key, name, emoji: emojiText || DEFAULT_EMOJI, color: parsedColor ?? defaultColor(key), description, persona }
  };
}

// ── Avatars ──────────────────────────────────────────────────────────────

const TWEMOJI_BASE = "https://cdn.jsdelivr.net/gh/jdecked/twemoji@15.1.0/assets/72x72/";

/**
 * The Twemoji PNG of an emoji, used as the character's webhook avatar.
 * Twemoji names files by code points joined with "-", without the FE0F
 * variation selector unless the sequence holds a zero-width joiner.
 */
export function emojiAvatarUrl(emoji: string): string {
  const points = [...emoji].map((ch) => ch.codePointAt(0)!);
  const kept = points.includes(0x200d) ? points : points.filter((p) => p !== 0xfe0f);
  return `${TWEMOJI_BASE}${kept.map((p) => p.toString(16)).join("-")}.png`;
}

// ── Memory ───────────────────────────────────────────────────────────────

/** Messages kept per member and character (both sides): the last few exchanges. */
export const MEMORY_TURNS = 12;
/** Each remembered message is cut to this many characters. */
export const TURN_MAX = 700;
/** The rolling summary the character keeps, in characters. */
export const NOTES_MAX = 600;
export const MESSAGE_MAX = 1000;
export const REPLY_MAX = 1800;

/** Pure: the memory after one exchange, oldest messages dropped past MEMORY_TURNS. */
export function appendTurns(turns: readonly IMemoryTurn[], userText: string, reply: string): IMemoryTurn[] {
  const next: IMemoryTurn[] = [
    ...turns,
    { role: "user", text: clip(userText, TURN_MAX) },
    { role: "character", text: clip(reply, TURN_MAX) }
  ];
  return next.slice(-MEMORY_TURNS);
}

export function clip(text: string, max: number): string {
  const t = text.trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

/** A character's answer made safe to post: no mass or user mentions, bounded length. */
export function cleanReply(text: string): string {
  return clip(
    text
      .replace(/@(everyone|here)/gi, "@\u200b$1")
      .replace(/<@[!&]?\d+>/g, "")
      .replace(/\n{3,}/g, "\n\n"),
    REPLY_MAX
  );
}

// ── Limits ───────────────────────────────────────────────────────────────

function envInt(name: string, fallback: number): number {
  const n = parseInt(process.env[name] || "", 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export interface CharacterLimits {
  /** Character replies and song ideas per server per UTC day. */
  chatServer: number;
  /** The same per member per UTC day, across servers. */
  chatMember: number;
  imageServer: number;
  imageMember: number;
  /** Images across every server per UTC day. */
  imageFleet: number;
  /** Custom characters a server may keep. */
  customCharacters: number;
}

/**
 * Daily limits for a member in a server. `premium` = the ai_dj perk or a
 * premium server (services/ai/aiAccess.ts); the bot owner is unlimited.
 * Every number can be changed with the env var named next to it.
 */
export function characterLimits(access: { premium: boolean; unlimited: boolean }): CharacterLimits {
  if (access.unlimited) {
    return {
      chatServer: Infinity,
      chatMember: Infinity,
      imageServer: Infinity,
      imageMember: Infinity,
      imageFleet: Infinity,
      customCharacters: envInt("CHARACTERS_CUSTOM_PREMIUM", 25)
    };
  }
  const p = access.premium;
  return {
    chatServer: p ? envInt("CHARACTERS_PREMIUM_DAILY", 500) : envInt("CHARACTERS_FREE_DAILY", 60),
    chatMember: p ? envInt("CHARACTERS_MEMBER_PREMIUM_DAILY", 100) : envInt("CHARACTERS_MEMBER_DAILY", 20),
    imageServer: p ? envInt("IMAGINE_PREMIUM_DAILY", 30) : envInt("IMAGINE_FREE_DAILY", 3),
    imageMember: p ? envInt("IMAGINE_MEMBER_PREMIUM_DAILY", 10) : envInt("IMAGINE_MEMBER_DAILY", 2),
    imageFleet: envInt("IMAGINE_FLEET_DAILY", 150),
    customCharacters: p ? envInt("CHARACTERS_CUSTOM_PREMIUM", 25) : envInt("CHARACTERS_CUSTOM_FREE", 3)
  };
}
