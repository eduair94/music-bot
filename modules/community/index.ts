import { defineModule } from "../../interfaces/Module";
import { onListeningMinute } from "../../services/levels/events";
import { registerComponentHandler } from "../../structs/componentRouter";
import leaderboard from "./commands/leaderboard";
import match from "./commands/match";
import rank from "./commands/rank";
import { registerCommunityBoards } from "./services/boards";
import { handleCommunityComponent } from "./services/components";
import { NAMESPACE } from "./services/leaderboardLogic";
import { recordListeningMinute } from "./services/listeningDays";

/**
 * The listening community: per-server ranks, every module's leaderboards,
 * the server's last 30 days and taste match. Built on the listener levels
 * (services/levels), the play history and the guess-the-song ranking.
 */

let started = false;
let listening = false;

export default defineModule({
  commands: [rank, leaderboard, match],
  setup() {
    if (started) return;
    started = true;
    registerCommunityBoards();
    registerComponentHandler(NAMESPACE, handleCommunityComponent, "community");
  },
  // Every instance, not only the primary: the tracker claims each person's
  // minute fleet-wide before emitting it, so each minute arrives here once
  // across all bots, from whichever bot played it.
  everyInstance() {
    if (listening) return;
    listening = true;
    onListeningMinute((minute) => void recordListeningMinute(minute));
  }
});
