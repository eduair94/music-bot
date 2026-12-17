import { defineModule } from "../../interfaces/Module";
import blackjack from "./commands/blackjack";
import craft from "./commands/craft";
import daily from "./commands/daily";
import duel from "./commands/duel";
import eco from "./commands/eco";
import fish from "./commands/fish";
import hunt from "./commands/hunt";
import mine from "./commands/mine";
import quests from "./commands/quests";
import roles from "./commands/roles";
import rob from "./commands/rob";
import { registerEconomyBoards } from "./services/boards";
import { registerEconomyComponents } from "./services/components";
import { attachListeningQuests } from "./services/listening";
import { startRecovery } from "./services/recovery";

/**
 * The economy module: one global wallet and vault per person, gathering
 * (/fish, /hunt, /mine) with tools that wear out, /craft, the shop and the
 * cross-server market, /blackjack, /duel and /rob, daily and weekly quests
 * (some fed by listening with Bypass), monthly seasons and a per-server role
 * shop. Coins have no cash value and are never sold.
 */
export default defineModule({
  commands: [daily, fish, hunt, mine, craft, quests, blackjack, duel, rob, roles, eco],
  setup({ client }) {
    registerEconomyComponents();
    registerEconomyBoards();
    // Modules load on the primary only, so the sweeps run in one process.
    startRecovery(client);
  },
  // Every bot: the tracker sends each listening minute once fleet-wide.
  everyInstance() {
    attachListeningQuests();
  }
});
