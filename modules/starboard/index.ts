import { defineModule } from "../../interfaces/Module";
import starboard from "./commands/starboard";
import { listen } from "./services/starboard";

/** Reactions are server-wide events: only the primary listens, so a server with several Bypass bots gets one board post. */
export default defineModule({
  commands: [starboard],
  setup({ client, isPrimary }) {
    if (isPrimary) listen(client);
  }
});
