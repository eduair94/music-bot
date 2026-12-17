import { defineModule } from "../../interfaces/Module";
import { registerLeaderboard } from "../../structs/leaderboards";
import { whenReady } from "../../utils/clientReady";
import invites from "./commands/invites";
import { inviterRank, listen, startTracking, topInviters } from "./services/invites";

/**
 * The board is registered in every process (/leaderboard may run wherever
 * commands do); listing invites and the invite events only on the primary,
 * so a server with several Bypass bots is listed once.
 */
export default defineModule({
  commands: [invites],
  setup({ client, isPrimary }) {
    registerLeaderboard({
      id: "invites",
      nameKey: "invites.board.name",
      emoji: "📨",
      unitKey: "invites.board.unit",
      top: topInviters,
      rankOf: inviterRank
    });
    if (!isPrimary) return;
    listen(client);
    whenReady(client, "Invites", startTracking);
  }
});
