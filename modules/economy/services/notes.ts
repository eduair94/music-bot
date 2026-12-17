import { i18n } from "../../../utils/i18n";
import type { LevelUp } from "./accounts";
import { coins } from "./ui";

/** One-line notes shared by several cards. */

export function levelUpNote(up: LevelUp): string {
  return `⭐ ${i18n.__mf("economy.levelUp", { level: up.level, coins: coins(up.coins) })}`;
}
