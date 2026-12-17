import { defineModule } from "../../interfaces/Module";
import game from "./commands/game";
import { registerGamesBoard } from "./services/board";
import { startResultsPoster } from "./services/resultsPoster";

export default defineModule({
  commands: [game],
  setup({ client, isPrimary }) {
    registerGamesBoard();
    // Every Bypass instance would see the same result; only the primary posts it.
    if (isPrimary) startResultsPoster(client);
  }
});
