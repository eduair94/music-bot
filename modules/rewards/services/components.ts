import { MessageFlags } from "discord.js";
import { DatabaseService } from "../../../services/database";
import { TelemetryService } from "../../../services/telemetry";
import { passEvent } from "../../../services/telemetry/events";
import { showEarned } from "./news";
import { rewardDb } from "../../../services/levels/awards";
import { getRedis } from "../../../shared/services/redis";
import { isSkinId } from "../../../shared/rewards";
import { chooseSkin } from "../../../shared/rewardsRead";
import { type ComponentInteraction, isButton, isStringSelect } from "../../../structs/componentRouter";
import { i18n } from "../../../utils/i18n";
import { grantBadges } from "./progress";
import { buildTab, isTab, NO_MENTIONS, publicSheet, type Tab, USUAL_ART, V2_FLAGS } from "./views";

/**
 * Presses on the Pass (`rewards:…`, registered from the module's setup). The
 * Pass itself is private, so only its owner can press its tabs; `open` sits on
 * public posts and gives whoever presses it their own.
 */

/** Counts what people use of the Pass. `source`: see PassBotEvent. */
function noteUse(interaction: ComponentInteraction, event: "open" | "tab" | "skin" | "show", source?: string): void {
  TelemetryService.getInstance().record(passEvent({ event, guildId: interaction.guildId, userId: interaction.user.id, source }));
}

/** Where an "open" button sits (the end of its custom id). Buttons posted before the id said it were on the last card or a post. */
const OPEN_FROM: readonly string[] = ["panel", "card", "post", "sheet"];

/** One public badge sheet per person in this time: showing off, not flooding. */
const SHOW_GAP_S = 120;

function nameOf(interaction: ComponentInteraction): string {
  const member = interaction.inCachedGuild() ? interaction.member : null;
  return member?.displayName ?? interaction.user.globalName ?? interaction.user.username;
}

const who = (interaction: ComponentInteraction) => ({ user: interaction.user, name: nameOf(interaction), guildId: interaction.guildId });

async function showOff(interaction: ComponentInteraction): Promise<unknown> {
  const refuse = (content: string) => interaction.reply({ content, flags: MessageFlags.Ephemeral });
  const free = await getRedis().set(`rewards:show:${interaction.user.id}`, "1", "EX", SHOW_GAP_S, "NX").catch(() => "OK");
  if (free !== "OK") return refuse(`⏳ ${i18n.__("rewards.badges.showWait")}`);
  await interaction.deferReply();
  noteUse(interaction, "show");
  return interaction.editReply({ ...(await publicSheet(interaction.user, nameOf(interaction))), flags: V2_FLAGS, allowedMentions: NO_MENTIONS });
}

/** People whose press is being answered. Their next one waits its turn: every tab may draw a picture on the process that plays the music. */
const answering = new Set<string>();

export async function handleRewardsComponent(interaction: ComponentInteraction, args: string[]): Promise<unknown> {
  const userId = interaction.user.id;
  if (answering.has(userId)) return interaction.isModalSubmit() ? undefined : interaction.deferUpdate();
  answering.add(userId);
  try {
    return await answer(interaction, args);
  } finally {
    answering.delete(userId);
  }
}

async function answer(interaction: ComponentInteraction, args: string[]): Promise<unknown> {
  const [action, value] = args;
  if (!DatabaseService.getInstance().isReady()) {
    return interaction.reply({ content: `⚠️ ${i18n.__("rewards.unavailable")}`, flags: MessageFlags.Ephemeral });
  }
  try {
    if (action === "open" && isButton(interaction)) {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      noteUse(interaction, "open", OPEN_FROM.includes(value) ? value : undefined);
      const badges = await grantBadges(interaction.user.id);
      if (interaction.guildId) showEarned(interaction.guildId, [{ userId: interaction.user.id, tasks: [], badges }]);
      return await interaction.editReply({ ...(await buildTab("tasks", who(interaction))), flags: V2_FLAGS, allowedMentions: NO_MENTIONS });
    }
    if (action === "show" && isButton(interaction)) return await showOff(interaction);

    let tab: Tab | null = null;
    if (action === "tab" && isButton(interaction) && isTab(value)) tab = value;
    if (action === "skin" && isStringSelect(interaction)) tab = "skins";
    if (!tab || interaction.isModalSubmit()) return;
    await interaction.deferUpdate();
    if (isStringSelect(interaction)) {
      const picked = interaction.values[0];
      const skin = picked !== USUAL_ART && isSkinId(picked) ? picked : null;
      await chooseSkin(rewardDb, interaction.user.id, skin);
      noteUse(interaction, "skin", skin ?? USUAL_ART);
    } else noteUse(interaction, "tab", tab);
    // `attachments: []` drops the picture of the tab they come from.
    return await interaction.editReply({ ...(await buildTab(tab, who(interaction))), attachments: [], allowedMentions: NO_MENTIONS });
  } catch (error) {
    console.warn("[Rewards] Pass view failed:", (error as Error)?.message ?? error);
    const content = `⚠️ ${i18n.__("rewards.unavailable")}`;
    const sorry = { content, flags: MessageFlags.Ephemeral } as const;
    return (interaction.deferred || interaction.replied ? interaction.followUp(sorry) : interaction.reply(sorry)).catch(() => undefined);
  }
}
