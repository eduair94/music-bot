import { defineModule } from "../../interfaces/Module";
import { registerComponentHandler } from "../../structs/componentRouter";
import ban from "./commands/ban";
import kick from "./commands/kick";
import mod from "./commands/mod";
import timeout from "./commands/timeout";
import warn from "./commands/warn";
import { handleComponent } from "./services/records";
import { startTempBanSweep } from "./services/tempBans";

export default defineModule({
  commands: [ban, kick, timeout, warn, mod],
  setup({ client }) {
    // The /mod cases page buttons, also on lists sent before a restart.
    registerComponentHandler("moderation", handleComponent, "moderation");
    // Temporary bans end on their own. Every process lifts the bans its own bot
    // made, not just the primary: a premium private bot or a fleet instance can
    // be the only Bypass in the server that banned (services/tempBans.ts).
    startTempBanSweep(client);
  }
});
