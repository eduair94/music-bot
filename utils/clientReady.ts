import { Client, Events } from "discord.js";

/**
 * Run `task` once the client is logged in and its guilds are cached: now if it
 * already is, else on ClientReady. Feature modules' setup runs before login,
 * so restoring timers, cleaning up channels or taking snapshots waits here.
 * A failing task is logged, never thrown into the gateway.
 */
export function whenReady(client: Client, label: string, task: (client: Client<true>) => Promise<unknown> | unknown): void {
  const run = (ready: Client<true>) => {
    Promise.resolve()
      .then(() => task(ready))
      .catch((error) => console.error(`[${label}] Startup task failed:`, error));
  };
  if (client.isReady()) run(client);
  else client.once(Events.ClientReady, run);
}
