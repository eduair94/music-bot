import type { PipelineStage } from "mongoose";
import { type LeaderboardBoard, type LeaderboardRow, leaderboard, registerLeaderboard } from "../../../structs/leaderboards";
import { EconomyAccount, EconomyMember } from "../models/EconomyAccount";
import { seasonId } from "./seasonLogic";

/**
 * The economy's server boards for /leaderboard (structs/leaderboards.ts):
 * "coins" — the richest members of the server by net worth (wallet + vault);
 * "season" — the most season points this season.
 * A server's members are the people who played the economy there
 * (EconomyMember): the bot has no member list without privileged intents.
 */

type ValueExpr = Record<string, unknown> | string;

/** Members of a server joined to their accounts, with the board's value as `value`. */
function memberValues(guildId: string, value: ValueExpr): PipelineStage[] {
  return [
    { $match: { guildId } },
    { $lookup: { from: EconomyAccount.collection.collectionName, localField: "userId", foreignField: "userId", as: "account" } },
    { $unwind: "$account" },
    { $project: { _id: 0, userId: 1, value } },
    { $match: { value: { $gt: 0 } } }
  ];
}

async function top(guildId: string, value: ValueExpr, limit: number): Promise<LeaderboardRow[]> {
  return EconomyMember.aggregate<LeaderboardRow>([...memberValues(guildId, value), { $sort: { value: -1, userId: 1 } }, { $limit: limit }]).exec();
}

async function rankOf(guildId: string, userId: string, value: ValueExpr): Promise<{ rank: number; value: number } | null> {
  const [own] = await EconomyMember.aggregate<LeaderboardRow>([...memberValues(guildId, value), { $match: { userId } }]).exec();
  if (!own) return null;
  const [ahead] = await EconomyMember.aggregate<{ n: number }>([...memberValues(guildId, value), { $match: { value: { $gt: own.value } } }, { $count: "n" }]).exec();
  return { rank: (ahead?.n ?? 0) + 1, value: own.value };
}

const NET = "$account.net";
const seasonPoints = () => ({ $cond: [{ $eq: ["$account.season.id", seasonId(Date.now())] }, "$account.season.points", 0] });

export const coinsBoard: LeaderboardBoard = {
  id: "coins",
  nameKey: "economy.board.coins.name",
  emoji: "🪙",
  unitKey: "economy.board.coins.unit",
  top: (guildId, limit) => top(guildId, NET, limit),
  rankOf: (guildId, userId) => rankOf(guildId, userId, NET)
};

export const seasonBoard: LeaderboardBoard = {
  id: "season",
  nameKey: "economy.board.season.name",
  emoji: "🏅",
  unitKey: "economy.board.season.unit",
  top: (guildId, limit) => top(guildId, seasonPoints(), limit),
  rankOf: (guildId, userId) => rankOf(guildId, userId, seasonPoints())
};

/** Registers both boards once per process. */
export function registerEconomyBoards(): void {
  for (const board of [coinsBoard, seasonBoard]) if (!leaderboard(board.id)) registerLeaderboard(board);
}
