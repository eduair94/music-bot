import { ClaudeCallError, type ClaudeEffort, claudeCredits } from "../../../services/ai/claudeCredits";
import { generateImage, type ImageQuality } from "../../../services/ai/images";
import { type CharacterProfile, type CleanCharacter, cleanReply } from "./logic";
import { loadMemory, saveExchange } from "./memory";
import {
  CHAT_SCHEMA,
  type ChatAnswer,
  characterSystemPrompt,
  chatUserPrompt,
  IMAGE_SIZES,
  type ImageSize,
  type ImageStyle,
  imagePrompt,
  REVIEW_SCHEMA,
  REVIEW_SYSTEM,
  type ReviewVerdict,
  reviewPrompt,
  sanitizeSong,
  SONG_SCHEMA,
  SONG_SYSTEM,
  type SongIdea,
  songUserPrompt
} from "./prompts";

/**
 * The module's calls to Claude (on the plan-credit keys, services/ai/claudeCredits.ts,
 * which records every call in ClaudeUsage) and to the image models
 * (services/ai/images.ts: OpenAI first, Venice as the last fallback).
 *
 * Env:
 *   CHARACTERS_MODEL   Claude model for chat, song ideas and reviews (default claude-haiku-5-5)
 *   CHARACTERS_EFFORT  its effort (default low: chat needs speed, not depth)
 *   IMAGINE_QUALITY    low | medium | high (default medium)
 *
 * Logs carry ids, models and cost only, never what members wrote.
 */

const MODEL = () => (process.env.CHARACTERS_MODEL || "claude-haiku-5-5").trim();
const EFFORT = (): ClaudeEffort => {
  const value = process.env.CHARACTERS_EFFORT?.trim();
  return value === "medium" || value === "high" ? value : "low";
};
const IMAGE_QUALITY = (): ImageQuality => {
  const value = process.env.IMAGINE_QUALITY?.trim();
  return value === "low" || value === "high" ? value : "medium";
};

export interface ChatRequest {
  character: CharacterProfile;
  guildId: string;
  guildName: string;
  userId: string;
  memberName: string;
  message: string;
}

/**
 * The character's answer to a member, with what it remembers of them; the
 * exchange is stored for next time. Throws ClaudeCallError when no answer comes.
 */
export async function characterReply(request: ChatRequest): Promise<string> {
  const { character, guildId, userId } = request;
  const memory = await loadMemory(guildId, userId, character.key);
  const result = await claudeCredits().generateJson<ChatAnswer>({
    feature: "characters_chat",
    model: MODEL(),
    effort: EFFORT(),
    system: characterSystemPrompt(character, request.guildName),
    prompt: chatUserPrompt({
      characterName: character.name,
      memberName: request.memberName,
      message: request.message,
      notes: memory.notes,
      turns: memory.turns
    }),
    schema: CHAT_SCHEMA,
    maxTokens: 1200,
    timeoutMs: 30_000
  });
  const reply = cleanReply(String(result.data?.reply ?? ""));
  if (!reply) throw new ClaudeCallError("invalid", "empty reply");
  console.log(`[Characters] ${character.key} replied in ${guildId} via ${result.model} on ${result.key} ($${result.costUsd.toFixed(5)})`);
  // A lost memory write costs a little context next time, not this answer.
  await saveExchange(guildId, userId, character.key, memory, { message: request.message, reply, notes: String(result.data?.notes ?? "") }).catch(
    (error) => console.warn("[Characters] memory write failed:", (error as Error)?.message ?? error)
  );
  return reply;
}

/** Whether a custom character may be used (real people, sexual, hateful, harassing or dangerous ones may not). */
export async function reviewCharacter(value: Pick<CleanCharacter, "name" | "description" | "persona">): Promise<ReviewVerdict> {
  const result = await claudeCredits().generateJson<{ verdict: ReviewVerdict }>({
    feature: "characters_review",
    model: MODEL(),
    effort: EFFORT(),
    system: REVIEW_SYSTEM,
    prompt: reviewPrompt(value),
    schema: REVIEW_SCHEMA,
    maxTokens: 600,
    timeoutMs: 20_000
  });
  return result.data?.verdict ?? "ok";
}

/** /imagine song: lyrics and a chord sketch, as text. Throws ClaudeCallError when nothing usable comes back. */
export async function songIdea(request: string, genre: string | null): Promise<SongIdea> {
  const result = await claudeCredits().generateJson<SongIdea>({
    feature: "characters_song",
    model: MODEL(),
    effort: EFFORT(),
    system: SONG_SYSTEM,
    prompt: songUserPrompt(request, genre),
    schema: SONG_SCHEMA,
    maxTokens: 2500,
    timeoutMs: 45_000
  });
  const song = sanitizeSong(result.data);
  if (song.sections.length === 0) throw new ClaudeCallError("invalid", "no sections");
  console.log(`[Characters] song idea via ${result.model} on ${result.key} ($${result.costUsd.toFixed(5)})`);
  return song;
}

/** /imagine image: one image from the first image provider that answers. */
export async function imagine(prompt: string, style: ImageStyle | null, size: ImageSize): Promise<{ image: Buffer; provider: string }> {
  const { width, height } = IMAGE_SIZES[size];
  const { image, provider, model } = await generateImage({
    prompt: imagePrompt(prompt, style),
    width,
    height,
    quality: IMAGE_QUALITY(),
    format: "jpeg",
    timeoutMs: 120_000
  });
  console.log(`[Characters] image ${width}x${height} from ${provider} (${model})`);
  return { image, provider };
}
