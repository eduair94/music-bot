import { ButtonInteraction } from "discord.js";
import { defineModule } from "../../interfaces/Module";
import { isButton, registerComponentHandler } from "../../structs/componentRouter";
import { whenReady } from "../../utils/clientReady";
import { replyPrivately } from "../../utils/safeReply";
import room from "./commands/room";
import { claim, roomById, setFlag, startRooms, type FlagAction } from "./services/rooms";

const FLAG_ACTIONS = new Set<string>(["lock", "unlock", "hide", "unhide"]);

/**
 * The hub listener and the cleanup run on the primary only: every Bypass
 * instance in a server receives the same voice events. /room and the room
 * card's buttons work wherever they are answered.
 */
export default defineModule({
  commands: [room],
  setup({ client, isPrimary }) {
    registerComponentHandler(
      "rooms",
      async (interaction, [action, channelId]) => {
        if (!isButton(interaction) || !interaction.inCachedGuild() || !channelId) return;
        const button = interaction as ButtonInteraction<"cached">;
        const ctx = await roomById(button.guild, channelId);
        if (typeof ctx === "string") return replyPrivately(button, ctx);
        if (action === "claim") return replyPrivately(button, await claim(ctx, button.user.id));
        if (FLAG_ACTIONS.has(action)) return replyPrivately(button, await setFlag(ctx, button.user.id, action as FlagAction));
      },
      "rooms"
    );
    if (isPrimary) whenReady(client, "Rooms", startRooms);
  }
});
