/**
 * Guess-the-song rules now live in shared/guessLogic.ts, so the Discord
 * Activity's music quiz (dashboard) scores and builds choices the same way.
 * This shim keeps the bot's imports where they were.
 */
export * from "../shared/guessLogic";
