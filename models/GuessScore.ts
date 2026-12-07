import { model, models, Schema } from "mongoose";

/**
 * Guess-the-song ranking: one row per server, player and period (a UTC
 * month "YYYY-MM", or "all"). services/guessRanking.ts adds each game's
 * scores when the game ends; `/guess leaderboard` reads the top rows.
 */
export interface IGuessScore {
  guildId: string;
  userId: string;
  period: string;
  points: number;
  correct: number;
  games: number;
  wins: number;
  updatedAt: Date;
}

const guessScoreSchema = new Schema<IGuessScore>(
  {
    guildId: { type: String, required: true },
    userId: { type: String, required: true },
    period: { type: String, required: true },
    points: { type: Number, default: 0 },
    correct: { type: Number, default: 0 },
    games: { type: Number, default: 0 },
    wins: { type: Number, default: 0 }
  },
  { timestamps: { createdAt: false, updatedAt: true }, collection: "guessscores" }
);

guessScoreSchema.index({ guildId: 1, period: 1, userId: 1 }, { unique: true });
guessScoreSchema.index({ guildId: 1, period: 1, points: -1, correct: -1 });

export const GuessScore = models.GuessScore || model<IGuessScore>("GuessScore", guessScoreSchema);
