import type { RESTPutAPIGuildIncidentActionsJSONBody } from "discord.js";
import { MAX_LOCKDOWN_MS } from "./durationLogic";

/**
 * /mod lockdown: Discord's own "pause invites" and "pause DMs" security
 * actions (PUT /guilds/{guild.id}/incident-actions). Each one is a timestamp
 * until which it holds, at most 24 hours ahead; null lifts it. The request
 * always carries both fields, so pausing invites never touches a DM pause a
 * moderator set by hand in the server settings, and vice versa.
 */

export const LOCKDOWN_TARGETS = ["both", "invites", "dms"] as const;
export type LockdownTarget = (typeof LOCKDOWN_TARGETS)[number];

/** The incident actions the server has now (Guild.incidentsData). */
export interface CurrentIncidents {
  invitesDisabledUntil: Date | null;
  dmsDisabledUntil: Date | null;
}

export interface LockdownRequest {
  on: boolean;
  target: LockdownTarget;
  /** How long the pause holds; capped at Discord's 24 hours. Ignored when lifting. */
  durationMs: number;
  now: number;
  current: CurrentIncidents | null;
}

/** A pause still running at `now`, as Discord's ISO timestamp, or null. */
function keep(until: Date | null | undefined, now: number): string | null {
  return until && until.getTime() > now ? until.toISOString() : null;
}

/** The JSON body for PUT /guilds/{guild.id}/incident-actions. */
export function lockdownPayload(request: LockdownRequest): Required<Pick<RESTPutAPIGuildIncidentActionsJSONBody, "invites_disabled_until" | "dms_disabled_until">> {
  const { on, target, now, current } = request;
  const until = new Date(now + Math.min(Math.max(0, request.durationMs), MAX_LOCKDOWN_MS)).toISOString();
  const touchesInvites = target !== "dms";
  const touchesDms = target !== "invites";
  const set = on ? until : null;
  return {
    invites_disabled_until: touchesInvites ? set : keep(current?.invitesDisabledUntil, now),
    dms_disabled_until: touchesDms ? set : keep(current?.dmsDisabledUntil, now)
  };
}

/** Whether anything is paused right now. */
export function lockdownActive(current: CurrentIncidents | null, now: number): boolean {
  return Boolean(keep(current?.invitesDisabledUntil, now) || keep(current?.dmsDisabledUntil, now));
}
