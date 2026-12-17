import { MessageFlags } from "discord.js";
import { type ComponentInteraction, isButton, isStringSelect } from "../../../structs/componentRouter";
import { i18n } from "../../../utils/i18n";
import { parseAction } from "./leaderboardLogic";
import { buildView, defaultView, NO_MENTIONS, V2_FLAGS } from "./views";

/**
 * Presses on /leaderboard messages (`community:…`, registered from the
 * module's setup). The member the message was made for moves it in place;
 * anyone else gets the view they picked as a private copy, with their own
 * position at the bottom.
 */
export async function handleCommunityComponent(interaction: ComponentInteraction, args: string[]): Promise<unknown> {
  if (!interaction.inCachedGuild()) return;
  const action = parseAction(args);
  if (!action) return;

  let view: string;
  let page = 0;
  if (action.kind === "page" && isButton(interaction)) {
    view = action.board;
    page = action.page;
  } else if (action.kind === "view" && isStringSelect(interaction)) {
    view = interaction.values[0] ?? defaultView();
  } else {
    return;
  }

  const guild = { id: interaction.guildId, name: interaction.guild.name };
  const own = interaction.user.id === action.viewerId;
  if (own) await interaction.deferUpdate();
  else await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const built = await buildView(guild, view, page, interaction.user.id);
    return await interaction.editReply({ ...built, ...(own ? {} : { flags: V2_FLAGS }), allowedMentions: NO_MENTIONS } as any);
  } catch (error) {
    console.warn("[Community] Leaderboard view failed:", (error as Error)?.message ?? error);
    const content = `⚠️ ${i18n.__("community.unavailable")}`;
    return own
      ? interaction.followUp({ content, flags: MessageFlags.Ephemeral }).catch(() => undefined)
      : interaction.editReply({ content }).catch(() => undefined);
  }
}
