import "server-only";
import { randomUUID } from "node:crypto";
import { launchPickKey } from "../../../../shared/activityGames";
import { GuildSettingsModel } from "../models/GuildSettings";
import { connectToDatabase } from "../mongodb";
import { withTimeout } from "../with-timeout";
import { buildMatch } from "./builders";
import { activityConfig } from "./config";
import { lookupInstance } from "./discord";
import {
  applyLaunchPick,
  backToLobby,
  beginLoading,
  canAnswer,
  changeSetup,
  closeEarly,
  createRoom,
  failLoading,
  joinRoom as joinState,
  type Refusal,
  type Result,
  type RoomState,
  startMatch,
} from "./engine";
import { recordMatch } from "./results";
import {
  activePlayers,
  advanceRoom,
  answersOf,
  isRememberedMember,
  loadRoom,
  markSeen,
  mutateRoom,
  rememberMember,
  saveSecret,
  storeAnswer,
  takeLaunchPick,
  waitForChange,
} from "./store";
import type { ActivityUser } from "./tokens";
import type { RoomAction, RoomView } from "./types";
import { buildView } from "./view";

/**
 * The games Activity's use cases, called by the api/activity routes: join a
 * room (after checking the player is really in that Discord activity),
 * long-poll it, and act on it (lobby setup, start, answer, back to lobby).
 */

/** Errors a route turns into an HTTP answer; `code` is also the client's message key (games.error.<code>). */
export class RoomError extends Error {
  constructor(
    public code: Refusal | "not_in_instance" | "unknown_instance" | "module_off" | "no_room" | "unavailable",
    public status: number,
  ) {
    super(code);
  }
}

const REFUSAL_STATUS: Record<Refusal, number> = {
  not_host: 403,
  not_in_room: 403,
  room_full: 409,
  bad_setup: 400,
  busy: 409,
  no_match: 409,
  closed: 409,
  bad_choice: 400,
};

/** Instance ids of dev mode (a plain browser outside Discord, never in production). */
const DEV_INSTANCE = /^dev-[\w-]{1,40}$/;
/** Discord instance ids: "i-<launch>-gc-<guild>-<channel>" today; accept any opaque id of that alphabet. */
const INSTANCE_ID = /^[\w-]{6,120}$/;
/** The longest a poll is held open; the client asks again at once. */
const POLL_HOLD_MS = 20_000;
const MODULE = "games";

export function isInstanceId(value: string): boolean {
  return INSTANCE_ID.test(value);
}

/** Apply an engine change that may be refused; the refusal becomes a RoomError. */
async function change(instanceId: string, fn: (state: RoomState) => Result<RoomState> | RoomState): Promise<RoomState> {
  let refusal: Refusal | null = null;
  const state = await mutateRoom(instanceId, (current) => {
    if (!current) return null;
    const out = fn(current);
    if ("ok" in out) {
      if (out.ok) return out.state;
      refusal = out.error;
      return current;
    }
    return out;
  });
  if (!state) throw new RoomError("no_room", 404);
  if (refusal) throw new RoomError(refusal, REFUSAL_STATUS[refusal]);
  return state;
}

async function viewFor(state: RoomState, user: ActivityUser, now: number): Promise<RoomView> {
  const match = state.match;
  const open = state.phase === "playing" && match?.stage === "open";
  const [active, answers] = await Promise.all([
    activePlayers(state.instanceId, now),
    open && match ? answersOf(match.id, match.round) : Promise.resolve({}),
  ]);
  return buildView(state, { viewerId: user.id, active, answers, now });
}

/** Advance a room on its clock; a match that just ended gets recorded. */
async function advance(instanceId: string, now: number): Promise<RoomState | null> {
  const before = await loadRoom(instanceId);
  const state = await advanceRoom(instanceId, now);
  if (state?.phase === "final" && before?.phase === "playing") await recordMatch(state);
  return state;
}

async function gamesTurnedOff(guildId: string): Promise<boolean> {
  const read = async () => {
    await connectToDatabase();
    // Raw read: the dashboard's GuildSettings schema does not declare the bot's disabledModules.
    const doc = await GuildSettingsModel.collection.findOne({ guildId }, { projection: { disabledModules: 1 } });
    return Array.isArray(doc?.disabledModules) && doc.disabledModules.includes(MODULE);
  };
  // A slow Mongo never keeps players out: the bot still refuses to post where the module is off.
  return (await withTimeout(read(), 1500)) ?? false;
}

/** Where the instance runs, after checking the user is in it (Discord's own list). */
async function verifyMembership(instanceId: string, user: ActivityUser, known: RoomState | null) {
  const config = activityConfig();
  if (config.devMode && DEV_INSTANCE.test(instanceId)) return { guildId: null, channelId: "dev" };
  if (known && (await isRememberedMember(instanceId, user.id))) return { guildId: known.guildId, channelId: known.channelId };

  // Discord lists a user a moment after their client connects: ask twice.
  for (let attempt = 0; attempt < 2; attempt++) {
    const instance = await lookupInstance(instanceId, config);
    if (!instance) throw new RoomError("unknown_instance", 404);
    if (instance.users.includes(user.id)) {
      await rememberMember(instanceId, user.id);
      return { guildId: instance.guildId, channelId: instance.channelId };
    }
    if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 900));
  }
  throw new RoomError("not_in_instance", 403);
}

/** Join (or rejoin) the room of an Activity instance, creating it for the first player. */
export async function joinRoom(instanceId: string, user: ActivityUser): Promise<RoomView> {
  const known = await loadRoom(instanceId);
  const where = await verifyMembership(instanceId, user, known);
  if (where.guildId && (await gamesTurnedOff(where.guildId))) throw new RoomError("module_off", 403);

  const pick = await takeLaunchPick(launchPickKey(where.channelId, user.id)).catch(() => null);
  const now = Date.now();
  let refusal: Refusal | null = null;
  const state = await mutateRoom(instanceId, (current) => {
    const room = current ?? createRoom({ instanceId, guildId: where.guildId, channelId: where.channelId, now });
    const joined = joinState(room, { id: user.id, name: user.name, avatar: user.avatar }, now);
    if (!joined.ok) {
      refusal = joined.error;
      return current;
    }
    return applyLaunchPick(joined.state, pick, now);
  });
  if (refusal) throw new RoomError(refusal, REFUSAL_STATUS[refusal]);
  if (!state) throw new RoomError("no_room", 404);
  await markSeen(instanceId, user.id, now);
  return viewFor(state, user, now);
}

async function memberState(instanceId: string, user: ActivityUser, now: number): Promise<RoomState> {
  const state = await advance(instanceId, now);
  if (!state) throw new RoomError("no_room", 404);
  if (!state.players[user.id]) throw new RoomError("not_in_room", 403);
  return state;
}

/**
 * The room once its version passes `since` (or a stage deadline comes, or
 * POLL_HOLD_MS passes): a long poll that works through Discord's proxy, which
 * a streaming response might not.
 */
export async function pollRoom(instanceId: string, user: ActivityUser, since: number, signal?: AbortSignal): Promise<RoomView> {
  let now = Date.now();
  await markSeen(instanceId, user.id, now);
  let state = await memberState(instanceId, user, now);
  if (state.v <= since) {
    const deadline = state.phase === "playing" && state.match ? state.match.stageEndsAt : state.phase === "loading" ? now + 2000 : null;
    const hold = Math.min(POLL_HOLD_MS, deadline !== null ? Math.max(0, deadline - now) + 60 : POLL_HOLD_MS);
    await waitForChange(instanceId, since, hold, signal);
    now = Date.now();
    state = await memberState(instanceId, user, now);
  }
  return viewFor(state, user, now);
}

async function start(instanceId: string, user: ActivityUser): Promise<RoomState> {
  const now = Date.now();
  const active = await activePlayers(instanceId, now);
  const loading = await change(instanceId, (s) => beginLoading(s, user.id, active, now));
  const config = activityConfig();
  const built = await buildMatch(loading.setup, config.secret).catch((error) => {
    console.error("[activity] Building a match failed:", (error as Error)?.message ?? error);
    return { ok: false as const, notice: "no_songs" as const };
  });
  if (!built.ok) return change(instanceId, (s) => failLoading(s, built.notice, Date.now()));
  const matchId = randomUUID();
  await saveSecret(matchId, built.match.secret);
  return change(instanceId, (s) => startMatch(s, { id: matchId, questions: built.match.questions }, Date.now()));
}

async function answer(instanceId: string, user: ActivityUser, round: number, choice: number): Promise<RoomState> {
  const now = Date.now();
  const state = await memberState(instanceId, user, now);
  const refusal = canAnswer(state, user.id, round, choice, now);
  if (refusal) throw new RoomError(refusal, REFUSAL_STATUS[refusal]);
  const match = state.match!;
  if (!(await storeAnswer(match.id, round, user.id, { choice, at: now }))) throw new RoomError("closed", 409);

  // Everyone here answered: reveal now rather than at the buzzer.
  const [answers, active] = await Promise.all([answersOf(match.id, round), activePlayers(instanceId, now)]);
  const waiting = Object.keys(state.players).filter((id) => active.has(id) && !answers[id]);
  if (waiting.length) return state;
  await change(instanceId, (s) => (s.match?.id === match.id && s.match.round === round ? closeEarly(s, Date.now()) : s));
  return (await advance(instanceId, Date.now())) ?? state;
}

/** One action of a player; answers with their fresh view of the room. */
export async function actOnRoom(instanceId: string, user: ActivityUser, action: RoomAction): Promise<RoomView> {
  const now = Date.now();
  await markSeen(instanceId, user.id, now);
  await memberState(instanceId, user, now);
  let state: RoomState;
  switch (action.type) {
    case "setup": {
      const active = await activePlayers(instanceId, now);
      state = await change(instanceId, (s) => changeSetup(s, user.id, action.setup, active, now));
      break;
    }
    case "start":
      state = await start(instanceId, user);
      break;
    case "answer":
      state = await answer(instanceId, user, action.round, action.choice);
      break;
    case "lobby": {
      const active = await activePlayers(instanceId, now);
      state = await change(instanceId, (s) => backToLobby(s, user.id, active, now));
      break;
    }
  }
  return viewFor(state, user, Date.now());
}

type SetupAction = Extract<RoomAction, { type: "setup" }>;

/** Parse a client's action body; null when it is not one (engine.mergeSetup checks the setup's fields). */
export function parseAction(body: unknown): RoomAction | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  switch (b.type) {
    case "setup":
      return b.setup && typeof b.setup === "object" ? { type: "setup", setup: b.setup as SetupAction["setup"] } : null;
    case "start":
    case "lobby":
      return { type: b.type };
    case "answer":
      return Number.isInteger(b.round) && Number.isInteger(b.choice) ? { type: "answer", round: b.round as number, choice: b.choice as number } : null;
    default:
      return null;
  }
}

/** The room's audio for a round: only the round being played (or the next one, to preload). */
export async function audioRoundAllowed(instanceId: string, user: ActivityUser, matchId: string, round: number): Promise<boolean> {
  const state = await memberState(instanceId, user, Date.now());
  const match = state.match;
  if (state.phase !== "playing" || !match || match.id !== matchId || match.game !== "quiz") return false;
  return round === match.round || (round === match.round + 1 && match.stage === "reveal");
}
