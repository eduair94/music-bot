import { ButtonInteraction } from "discord.js";
import { defineModule } from "../../interfaces/Module";
import { isButton, registerComponentHandler } from "../../structs/componentRouter";
import { whenReady } from "../../utils/clientReady";
import { ownsSlashCommands } from "../../utils/instance";
import giveaway from "./commands/giveaway";
import { onButton, startScheduler } from "./services/giveaways";

/**
 * Giveaways run where they were started: the process of the bot that posted
 * the card (the primary, or a premium private bot in its servers) ends them,
 * since only it can edit that card. Fleet instances never post one (they
 * own no slash commands), so the scheduler runs only where commands do.
 */
export default defineModule({
  commands: [giveaway],
  setup({ client }) {
    registerComponentHandler(
      "giveaways",
      (interaction, [action, id]) => {
        if (!isButton(interaction) || !interaction.inCachedGuild() || !id) return;
        return onButton(interaction as ButtonInteraction<"cached">, action, id);
      },
      "giveaways"
    );
    if (ownsSlashCommands) whenReady(client, "Giveaways", startScheduler);
  }
});
