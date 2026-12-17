import { type Model, model, models, Schema } from "mongoose";

/**
 * A ledger transaction: coin and item moves across accounts that must all
 * happen or none (a duel's payout, a robbery, a market sale). Written before
 * any account changes, so a transaction a restart cut short is found and
 * finished by the recovery sweep (services/ledger.ts). Kept 30 days.
 */
export interface ILedgerStep {
  userId: string;
  wallet?: number;
  vault?: number;
  items?: Record<string, number>;
  /** Extra non-negative counters (stats.*, earned…). */
  inc?: Record<string, number>;
  set?: Record<string, unknown>;
  /** Extra filter the account must match (e.g. a shield not active). */
  where?: Record<string, unknown>;
}

export type TxStatus = "pending" | "done" | "failed";

export interface IEconomyTx {
  _id: string;
  kind: string;
  steps: ILedgerStep[];
  status: TxStatus;
  /** Index of the step that was refused (failed only). */
  failedStep: number | null;
  /** Failed and every applied debit given back. */
  undone: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

const txSchema = new Schema<IEconomyTx>(
  {
    _id: { type: String, required: true },
    kind: { type: String, required: true },
    steps: { type: [Schema.Types.Mixed], default: [] },
    status: { type: String, enum: ["pending", "done", "failed"], default: "pending" },
    failedStep: { type: Number, default: null },
    undone: { type: Boolean, default: false }
  },
  { timestamps: true, collection: "economytxs", versionKey: false }
);

txSchema.index({ status: 1, createdAt: 1 });
txSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 86_400 });

export const EconomyTx: Model<IEconomyTx> = (models.EconomyTx as Model<IEconomyTx> | undefined) ?? model<IEconomyTx>("EconomyTx", txSchema);
