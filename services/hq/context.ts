import type { Client, Guild, GuildTextBasedChannel, Role } from "discord.js";

/** What the parts of the official server share: the bot and how to find things there by name. */
export interface HqContext {
  client: Client;
  guild(): Guild | null;
  /** By the name after the "・", e.g. "arrivals". */
  channel(name: string): GuildTextBasedChannel | null;
  /** By name without its leading emoji, any case. */
  role(name: string): Role | null;
}

/** The violet of the logo. */
export const HQ_ACCENT = 0x8b5cf6;

/** Runs `job` every `everyMs`, first after `firstMs`; never twice at once, errors logged. */
export function repeat(label: string, firstMs: number, everyMs: number, job: () => Promise<unknown>): void {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await job();
    } catch (error) {
      console.warn(`[HQ] ${label} failed:`, (error as Error)?.message ?? error);
    } finally {
      running = false;
    }
  };
  setTimeout(() => {
    void run();
    setInterval(() => void run(), everyMs).unref();
  }, firstMs).unref();
}
