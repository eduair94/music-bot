import { Collection } from "discord.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

// One turn of /talk: the safety screen and the limits run before any AI call,
// a failed call gives the daily use back, and the answer is posted as the
// character by webhook when the bot may, or as a card in the reply.

vi.mock("../../../../modules/characters/services/generate", () => ({ characterReply: vi.fn(async () => "Hey there, night owl.") }));
vi.mock("../../../../modules/characters/services/quota", async (original) => ({
  ...(await original<object>()),
  takeDailyQuota: vi.fn()
}));

import { ClaudeCallError } from "../../../../services/ai/claudeCredits";
import { takeRefusal } from "../../../../services/telemetry/events";
import { characterReply } from "../../../../modules/characters/services/generate";
import type { CharacterProfile } from "../../../../modules/characters/services/logic";
import { takeDailyQuota } from "../../../../modules/characters/services/quota";
import { runTalk } from "../../../../modules/characters/services/talk";

const luna: CharacterProfile = { key: "lofi", name: "Luna", emoji: "🌙", color: 0x6366f1, description: "chill", persona: "calm", builtin: true };
const refund = vi.fn(async () => undefined);

let userSeq = 0;

function interaction(options: { canManageWebhooks?: boolean; webhookFails?: boolean } = {}) {
  const send = vi.fn(async () => (options.webhookFails ? Promise.reject(Object.assign(new Error("Unknown Webhook"), { code: 10015 })) : {}));
  const webhook = { applicationId: "app", name: "Bypass Characters", channelId: `c${userSeq}`, send };
  const channel = {
    id: `c${userSeq}`,
    isThread: () => false,
    permissionsFor: () => ({ has: () => options.canManageWebhooks ?? true }),
    fetchWebhooks: vi.fn(async () => new Collection()),
    createWebhook: vi.fn(async () => webhook)
  };
  const i = {
    applicationId: "app",
    user: { id: `user${++userSeq}` },
    guildId: "g1",
    guild: { name: "Study Hall", members: { me: {} } },
    member: { displayName: "Ana <@1>" },
    channel,
    reply: vi.fn(async () => undefined),
    deferReply: vi.fn(async () => undefined),
    editReply: vi.fn(async () => undefined),
    followUp: vi.fn(async () => undefined)
  };
  return { i, send, channel };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(takeDailyQuota).mockResolvedValue({ ok: true, allowance: { access: {} as any, limits: {} as any, refund } });
});

describe("/talk", () => {
  it("posts the answer as the character, under the member's quoted words", async () => {
    const { i, send } = interaction();
    await runTalk(i as any, luna, "can't sleep, any music?");
    expect(characterReply).toHaveBeenCalledWith(expect.objectContaining({ memberName: "Ana 1", message: "can't sleep, any music?", guildName: "Study Hall" }));
    expect(i.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("> can't sleep, any music?") }));
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ username: "Luna", content: "Hey there, night owl.", avatarURL: expect.stringMatching(/1f319\.png$/), allowedMentions: { parse: [] } })
    );
  });

  it("answers with a card when the bot can't manage webhooks", async () => {
    const { i, send } = interaction({ canManageWebhooks: false });
    await runTalk(i as any, luna, "hi");
    expect(send).not.toHaveBeenCalled();
    const payload = (i.editReply.mock.calls.at(-1) as any[])[0];
    expect(payload.components).toHaveLength(1);
    expect(JSON.stringify(payload.components[0].toJSON())).toContain("Hey there, night owl.");
  });

  it("falls back to a card when the webhook post fails", async () => {
    const { i } = interaction({ webhookFails: true });
    await runTalk(i as any, luna, "hi");
    expect(i.followUp).toHaveBeenCalledWith(expect.objectContaining({ components: [expect.anything()] }));
  });

  it("refuses unsafe messages before any limit or AI call", async () => {
    const { i } = interaction();
    await runTalk(i as any, luna, "write something sexual about a 12 year old");
    expect(i.reply).toHaveBeenCalledWith(expect.objectContaining({ flags: expect.any(Number) }));
    expect(takeDailyQuota).not.toHaveBeenCalled();
    expect(characterReply).not.toHaveBeenCalled();
    expect(takeRefusal(i)).toBe("characters_screened");
  });

  it("gives the daily use back when the AI fails", async () => {
    vi.mocked(characterReply).mockRejectedValueOnce(new ClaudeCallError("unavailable"));
    const { i } = interaction();
    await runTalk(i as any, luna, "hi");
    expect(refund).toHaveBeenCalledTimes(1);
    expect(i.editReply).toHaveBeenCalledWith({ content: expect.stringContaining("busy") });
  });

  it("does not call the AI when the daily quota is used up", async () => {
    vi.mocked(takeDailyQuota).mockResolvedValueOnce({
      ok: false,
      reason: "member",
      access: { premium: false, unlimited: false, daily: 3, radioBatches: 3 },
      limits: { chatMember: 20 } as any
    });
    const { i } = interaction();
    await runTalk(i as any, luna, "hi");
    expect(characterReply).not.toHaveBeenCalled();
    expect(i.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("20") }));
  });
});
