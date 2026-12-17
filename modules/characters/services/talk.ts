import {
  type ChatInputCommandInteraction,
  type GuildTextBasedChannel,
  type ModalSubmitInteraction,
  PermissionFlagsBits,
  type Webhook
} from "discord.js";
import { publicReply } from "../../../utils/aiReplies";
import { ClaudeCallError } from "../../../services/ai/claudeCredits";
import { noteRefusal } from "../../../services/telemetry/events";
import { i18n } from "../../../utils/i18n";
import { characterReply } from "./generate";
import { type CharacterProfile, clip, emojiAvatarUrl } from "./logic";
import { reserveSlot, takeDailyQuota } from "./quota";
import { screenText } from "./safety";
import { answerCard, EPHEMERAL, failureLine, quoteLine, refusalReply, replyRow, V2 } from "./ui";

/**
 * One turn of a conversation with a character, from /talk or from the Reply
 * button's modal (the bot has no Message Content intent, so members answer
 * through interactions). The answer is posted by a webhook with the
 * character's name and avatar when the bot may manage webhooks in the
 * channel; otherwise it comes back as a card in the reply.
 */

type TalkInteraction = ChatInputCommandInteraction<"cached"> | ModalSubmitInteraction<"cached">;

const WEBHOOK_NAME = "Bypass Characters";
/** One webhook per channel, found or made once per process. */
const webhooks = new Map<string, Webhook>();

/** The channel a webhook must belong to (a thread's parent, or the channel itself); null where webhooks can't post. */
function webhookHome(channel: GuildTextBasedChannel) {
  const home = channel.isThread() ? channel.parent : channel;
  if (!home || !("createWebhook" in home)) return null;
  return { home, threadId: channel.isThread() ? channel.id : undefined };
}

interface CharacterHook {
  webhook: Webhook;
  threadId?: string;
}

async function characterWebhook(interaction: TalkInteraction): Promise<CharacterHook | null> {
  const channel = interaction.channel;
  const me = interaction.guild.members.me;
  if (!channel || !me) return null;
  const target = webhookHome(channel);
  if (!target) return null;
  if (!channel.permissionsFor(me)?.has(PermissionFlagsBits.ManageWebhooks)) return null;
  const cached = webhooks.get(target.home.id);
  if (cached) return { webhook: cached, threadId: target.threadId };
  try {
    const existing = await target.home.fetchWebhooks();
    let webhook = existing.find((w) => w.applicationId === interaction.applicationId && w.name === WEBHOOK_NAME) as Webhook | undefined;
    webhook ??= await target.home.createWebhook({ name: WEBHOOK_NAME, reason: "AI characters (/talk)" });
    webhooks.set(target.home.id, webhook);
    return { webhook, threadId: target.threadId };
  } catch (error) {
    // Full channel (15 webhooks), a race with another instance, a permission change: answer with the card.
    console.warn("[Characters] no webhook in this channel:", (error as Error)?.message ?? error);
    return null;
  }
}

/** Post the answer as the character; false when it failed and has to go in a card instead. */
async function postAsCharacter(found: CharacterHook, character: CharacterProfile, reply: string): Promise<boolean> {
  try {
    await found.webhook.send({
      username: character.name,
      avatarURL: emojiAvatarUrl(character.emoji),
      content: reply,
      components: [replyRow(character.key)],
      allowedMentions: { parse: [] },
      ...(found.threadId ? { threadId: found.threadId } : {})
    });
    return true;
  } catch (error) {
    // Deleted by someone (Unknown Webhook): forget it, the next turn makes a new one.
    if ((error as { code?: number })?.code === 10015) webhooks.delete(found.webhook.channelId);
    console.warn("[Characters] webhook post failed:", (error as Error)?.message ?? error);
    return false;
  }
}

export async function runTalk(interaction: TalkInteraction, character: CharacterProfile, rawMessage: string): Promise<unknown> {
  const message = rawMessage.trim();
  if (!message) return interaction.reply({ content: i18n.__("characters.talk.empty"), flags: EPHEMERAL });
  if (screenText(message)) {
    noteRefusal(interaction, "characters_screened");
    return interaction.reply({ content: `🚫 ${i18n.__("characters.safety.refused")}`, flags: EPHEMERAL });
  }
  const slot = reserveSlot("chat", interaction.user.id, interaction.guildId);
  if (typeof slot === "string") {
    noteRefusal(interaction, `characters_${slot}`);
    return interaction.reply(refusalReply("chat", slot));
  }

  try {
    // Quota and premium lookups hit Mongo, and Claude takes a few seconds: defer first.
    await interaction.deferReply();
    const quota = await takeDailyQuota("chat", interaction.user.id, interaction.guildId);
    if (!quota.ok) {
      noteRefusal(interaction, `characters_quota_${quota.reason}`);
      return interaction.editReply(publicReply(refusalReply("chat", quota.reason, quota.access, quota.limits)));
    }

    let reply: string;
    try {
      reply = await characterReply({
        character,
        guildId: interaction.guildId,
        guildName: interaction.guild.name,
        userId: interaction.user.id,
        memberName: clip(interaction.member.displayName.replace(/[<>@#`]/g, ""), 32) || "Member",
        message
      });
    } catch (error) {
      await quota.allowance.refund();
      const reason = error instanceof ClaudeCallError ? error.reason : "error";
      if (reason === "error") console.error("[Characters] reply failed:", (error as Error)?.message ?? error);
      noteRefusal(interaction, `characters_${reason}`);
      return interaction.editReply({ content: failureLine(reason) });
    }

    const card = { components: [answerCard(character, message, reply)], flags: V2, allowedMentions: { parse: [] } } as const;
    const hook = await characterWebhook(interaction);
    if (!hook) return interaction.editReply(card);
    // The member's words in the reply (it sits above the webhook post), then the character speaks.
    await interaction.editReply({ content: quoteLine(message, character), allowedMentions: { parse: [] } });
    if (await postAsCharacter(hook, character, reply)) return;
    return interaction.followUp(card);
  } finally {
    slot.release();
  }
}
