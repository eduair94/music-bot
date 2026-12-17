import { defineModule } from "../../interfaces/Module";
import { registerComponentHandler } from "../../structs/componentRouter";
import character from "./commands/character";
import imagine from "./commands/imagine";
import talk from "./commands/talk";
import { handleCharacterComponent } from "./services/components";
import { NS } from "./services/ui";

/**
 * AI characters (Green-bot's /talk, /characters, /forget and /imagine):
 *   /talk       talk to a character in the channel (webhook voice, short memory, Reply button)
 *   /character  list, info, create, edit, delete, forget
 *   /imagine    an image (when an image key is set) or a song idea in text
 * Claude runs on the plan-credit keys (services/ai/claudeCredits.ts), images
 * through services/ai/images.ts, both counted in the AI quotas (services/quota.ts).
 * No listeners: every instance answers its own interactions, so the setup is
 * the same on the primary and the rest of the fleet.
 */
export default defineModule({
  commands: [talk, character, imagine],
  setup() {
    registerComponentHandler(NS, handleCharacterComponent, "characters");
  }
});
