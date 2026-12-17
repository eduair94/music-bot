import type { Client } from "discord.js";
import { DatabaseService } from "../../../services/database";
import { recoverBlackjack } from "./blackjack";
import { recoverDuels } from "./duel";
import { recoverTxs } from "./ledger";
import { mongoLedger } from "./ledgerStore";
import { recoverMarket } from "./market";
import { recoverRolePurchases } from "./roleShop";
import { sweepSeasons } from "./season";

/**
 * The primary's economy sweeps. Every minute: finish ledger transactions,
 * hands, duels, market moves and role purchases a restart cut short, stand
 * idle hands, expire old challenges and listings. Every hour: close
 * finished seasons on accounts nobody touched. Every step is idempotent, so
 * a sweep overlapping a live action never moves coins twice.
 */

const SWEEP_MS = 60_000;
const SEASON_MS = 3_600_000;
const TX_STALE_MS = 30_000;

let timers: NodeJS.Timeout[] = [];
let running = false;

async function step(name: string, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (error) {
    console.warn(`[Economy] Sweep "${name}" failed:`, (error as Error)?.message ?? error);
  }
}

export async function sweepOnce(client: Client): Promise<void> {
  if (running || !DatabaseService.getInstance().isReady()) return;
  running = true;
  try {
    await step("ledger", () => recoverTxs(mongoLedger, TX_STALE_MS));
    await step("blackjack", () => recoverBlackjack());
    await step("duels", () => recoverDuels());
    await step("market", () => recoverMarket());
    await step("roles", () => recoverRolePurchases(client));
  } finally {
    running = false;
  }
}

export function startRecovery(client: Client): void {
  if (timers.length) return;
  const sweep = setInterval(() => void sweepOnce(client), SWEEP_MS);
  const seasons = setInterval(() => {
    if (DatabaseService.getInstance().isReady()) void step("seasons", () => sweepSeasons());
  }, SEASON_MS);
  // First pass soon after start: a restart is exactly when something was cut.
  const first = setTimeout(() => void sweepOnce(client), 20_000);
  timers = [sweep, seasons, first];
  for (const timer of timers) timer.unref?.();
}

export function stopRecovery(): void {
  for (const timer of timers) clearInterval(timer);
  timers = [];
}
