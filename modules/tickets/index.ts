import { ButtonInteraction, Events, ModalSubmitInteraction, StringSelectMenuInteraction } from "discord.js";
import { defineModule } from "../../interfaces/Module";
import { isButton, isStringSelect, registerComponentHandler, type ComponentInteraction } from "../../structs/componentRouter";
import ticket from "./commands/ticket";
import { askCloseReason, claimTicket, closeTicket, deleteTicket, forgetChannel, openFromMenu, openTicket, reopenTicket, ticketById } from "./services/tickets";

/**
 * The panel (`tickets:open`, `tickets:reason`) and the buttons in a ticket
 * (`tickets:close|claim|reopen|delete:<id>`, the close modal
 * `tickets:closemodal:<id>`).
 */
async function onComponent(interaction: ComponentInteraction, [action, id]: string[]): Promise<unknown> {
  if (!interaction.inCachedGuild()) return;
  if (interaction.isModalSubmit()) {
    if (action !== "closemodal" || !id) return;
    const modal = interaction as ModalSubmitInteraction<"cached">;
    const found = await ticketById(modal, id);
    return found && closeTicket(modal, found, modal.fields.getTextInputValue("reason"));
  }
  if (isStringSelect(interaction)) {
    const select = interaction as StringSelectMenuInteraction<"cached">;
    return action === "reason" ? openFromMenu(select, select.values[0]) : undefined;
  }
  if (!isButton(interaction)) return;
  const button = interaction as ButtonInteraction<"cached">;
  if (action === "open") return openTicket(button, null);
  if (!id) return;
  if (action === "close") return askCloseReason(button, id);
  const found = await ticketById(button, id);
  if (!found) return;
  if (action === "claim") return claimTicket(button, found);
  if (action === "reopen") return reopenTicket(button, found);
  if (action === "delete") return deleteTicket(button, found);
}

/**
 * Tickets are driven by interactions, which reach whichever Bypass bot posted
 * the panel or card. The only listener is bookkeeping on the primary: a
 * ticket's thread or channel deleted by hand is marked deleted, so it stops
 * counting against the member's open tickets (other processes check that
 * lazily when a member reaches the limit).
 */
export default defineModule({
  commands: [ticket],
  setup({ client, isPrimary }) {
    registerComponentHandler("tickets", onComponent, "tickets");
    if (!isPrimary) return;
    const forget = (channelId: string) =>
      void forgetChannel(channelId).catch((error) => console.warn("[Tickets] Could not forget a deleted ticket:", (error as Error)?.message ?? error));
    client.on(Events.ThreadDelete, (thread) => forget(thread.id));
    client.on(Events.ChannelDelete, (channel) => forget(channel.id));
  }
});
