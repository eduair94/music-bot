import { type Message, MessageType, PollLayoutType } from "discord.js";
import { getRedis } from "../../shared/services/redis";
import { utcDay } from "../../shared/usage";
import { claudeCredits } from "../ai/claudeCredits";
import type { HqContext } from "./context";
import { cleanPoll, type DailyPoll, dailyDue, fallbackPoll } from "./logic";

/**
 * One music poll a day in #general: something to answer with a tap. The day
 * before's is removed when nobody voted or wrote after it, so the channel
 * never turns into a list of questions without answers.
 */

const MODEL = () => (process.env.HQ_AI_MODEL || "haiku").trim();
/** The day's poll is claimed in Redis: in a busy channel the last one is soon out of the messages read here. */
const dayKey = (now: Date) => `hq:poll:${utcDay(now.getTime())}`;
const CLAIM_TTL_S = 2 * 86_400;
/** Closes before the next one is due. */
const POLL_HOURS = 23;

const SYSTEM = `You write the daily poll of the Discord server of Bypass, a music bot. Members are from many countries, mostly gamers and music fans aged 16 to 30.
Write one short, playful question about music or listening together that anyone can answer with a tap, and 3 to 5 answers people would really disagree about. Taste, habits, hypotheticals, "which one goes first" and friendly music debates work well.
Rules: plain English, no greeting, no hashtags, no emoji in the texts (each answer has its own emoji field with exactly one emoji), nothing about politics, religion, sex, drugs, tragedies or private life, no insults to artists or fans, no facts that could be wrong. Question under 120 characters, answers under 45.
Do not repeat or rephrase the earlier questions.`;

const SCHEMA = {
  type: "object",
  properties: {
    question: { type: "string" },
    answers: {
      type: "array",
      items: {
        type: "object",
        properties: { text: { type: "string" }, emoji: { type: "string" } },
        required: ["text", "emoji"],
        additionalProperties: false
      }
    }
  },
  required: ["question", "answers"],
  additionalProperties: false
};

async function writePoll(earlier: readonly string[], today: string): Promise<DailyPoll> {
  try {
    const { data } = await claudeCredits().generateJson<DailyPoll>({
      feature: "hq_daily_poll",
      model: MODEL(),
      effort: "low",
      system: SYSTEM,
      prompt: `Today is ${today}.\nEarlier questions:\n${earlier.map((q) => `- ${q}`).join("\n") || "(none)"}`,
      schema: SCHEMA,
      maxTokens: 800,
      timeoutMs: 30_000
    });
    const poll = cleanPoll(data);
    if (poll) return poll;
  } catch (error) {
    console.warn("[HQ] No AI poll today, using a written one:", (error as Error)?.message ?? error);
  }
  return fallbackPoll(earlier);
}

/** Nobody voted on it and nobody wrote after it. */
export function unanswered(poll: Message, recent: readonly Message[]): boolean {
  const votes = poll.poll?.answers.reduce((sum, answer) => sum + (answer.voteCount ?? 0), 0) ?? 0;
  return votes === 0 && !recent.some((m) => m.createdTimestamp > poll.createdTimestamp && !m.author.bot && !m.system);
}

export async function postDailyPoll(hq: HqContext, now = new Date()): Promise<boolean> {
  const channel = hq.channel("general");
  if (!channel) return false;
  const recent = [...(await channel.messages.fetch({ limit: 100, cache: false })).values()];
  const mine = recent.filter((m) => m.author.id === hq.client.user!.id);
  const polls = mine.filter((m) => m.poll).sort((a, b) => b.createdTimestamp - a.createdTimestamp);
  if (!dailyDue(now, polls[0]?.createdTimestamp ?? null)) return false;
  if ((await getRedis().set(dayKey(now), "1", "EX", CLAIM_TTL_S, "NX")) !== "OK") return false;

  const earlier = polls.map((m) => m.poll!.question.text).filter((q): q is string => Boolean(q));
  const poll = await writePoll(earlier.slice(0, 20), now.toISOString().slice(0, 10));
  try {
    await channel.send({
      poll: {
        question: { text: poll.question },
        answers: poll.answers,
        duration: POLL_HOURS,
        allowMultiselect: false,
        layoutType: PollLayoutType.Default
      }
    });
  } catch (error) {
    await getRedis().del(dayKey(now));
    throw error;
  }
  const last = polls[0];
  if (last && unanswered(last, recent)) {
    // With it goes Discord's "the poll has closed" line.
    const results = mine.filter((m) => m.type === MessageType.PollResult && m.reference?.messageId === last.id);
    for (const old of [last, ...results]) await old.delete().catch(() => undefined);
  }
  return true;
}
