/**
 * What a client may see of a room. Pure: the store passes in who is here and
 * this round's answers; this decides what leaves the server. A round's answer
 * (`reveal`) and everyone's choices (`outcomes`) appear only once the round is
 * revealed; while it is open, players see who answered, never what.
 */
import { effectiveHost, ranking, type RoomState, type StoredAnswer } from "./engine";
import type { MatchView, RoomView } from "./types";

export interface ViewContext {
  viewerId: string;
  active: ReadonlySet<string>;
  /** Answers of the current round (only read while it is open). */
  answers: Record<string, StoredAnswer>;
  now: number;
}

function matchView(state: RoomState, ctx: ViewContext): MatchView | null {
  const match = state.match;
  if (!match || (state.phase !== "playing" && state.phase !== "final")) return null;
  const revealed = state.phase === "final" || match.stage === "reveal";
  const open = state.phase === "playing" && match.stage === "open";
  return {
    id: match.id,
    game: match.game,
    setup: match.setup,
    total: match.total,
    round: match.round,
    stage: match.stage,
    stageEndsAt: match.stageEndsAt,
    opensAt: match.opensAt,
    closesAt: match.closesAt,
    question: match.questions[match.round],
    reveal: revealed ? match.reveals[match.round] ?? null : null,
    answered: open ? Object.keys(ctx.answers) : [],
    outcomes: revealed ? match.outcomes : null,
    mine: revealed ? match.outcomes?.[ctx.viewerId]?.choice ?? null : ctx.answers[ctx.viewerId]?.choice ?? null,
    scores: match.scores,
    ranking: ranking(state, match.scores),
  };
}

export function buildView(state: RoomState, ctx: ViewContext): RoomView {
  return {
    v: state.v,
    now: ctx.now,
    instanceId: state.instanceId,
    inGuild: Boolean(state.guildId),
    phase: state.phase,
    hostId: effectiveHost(state, ctx.active),
    players: Object.values(state.players)
      .sort((a, b) => a.joinedAt - b.joinedAt)
      .map((p) => ({ ...p, active: ctx.active.has(p.id) })),
    setup: state.setup,
    notice: state.notice,
    match: matchView(state, ctx),
  };
}
