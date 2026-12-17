import { defineManifest } from "../../interfaces/Module";

/**
 * Games: /game opens Bypass's Discord Activity (music quiz, Higher or Lower,
 * Finish the lyric), posts each match's results card in the channel and ranks
 * players on the "games" leaderboard. The games themselves run in the
 * dashboard's Activity app (dashboard/src/app/activity); shared/activityGames.ts
 * is the contract between the two. No gateway intents.
 */
export default defineManifest({ name: "games", toggleable: true, load: () => import(".") });
