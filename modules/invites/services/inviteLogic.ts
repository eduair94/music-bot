/**
 * Invite-use tracking (services/invites.ts), free of Discord and Mongo.
 *
 * Without the privileged Server Members intent the bot never hears that
 * someone joined. What it can see is each invite's use count (Manage Server
 * lists them), so it compares snapshots and credits every new use to the
 * invite's creator. That counts uses, not members: who joined, and whether
 * they stayed, stays unknown.
 */

/** One invite as last seen. Times are ms since epoch; null = never expires / unknown. */
export interface InviteState {
  code: string;
  /** Null for the vanity URL and widget invites: nobody to credit. */
  inviterId: string | null;
  uses: number;
  /** 0 = unlimited. */
  maxUses: number;
  expiresAt: number | null;
  createdAt: number | null;
}

export interface InviteDiff {
  /** inviterId → uses gained since the last snapshot. */
  gains: Map<string, number>;
  /** What to store as the new snapshot. */
  snapshot: InviteState[];
}

function credit(gains: Map<string, number>, inviterId: string | null, uses: number): void {
  if (!inviterId || uses <= 0) return;
  gains.set(inviterId, (gains.get(inviterId) ?? 0) + uses);
}

/**
 * The uses gained between two snapshots, per inviter. A code seen before
 * gains its new uses; a code made since the last snapshot gains all of its
 * uses; a code that was already there when tracking started (or is simply
 * unknown) gains nothing, since its uses happened before. Without a previous
 * snapshot (`prevSnapshotAt` null) nothing is credited: this is the baseline.
 */
export function diffInviteUses(prev: readonly InviteState[], next: readonly InviteState[], prevSnapshotAt: number | null): InviteDiff {
  const gains = new Map<string, number>();
  if (prevSnapshotAt !== null) {
    const before = new Map(prev.map((invite) => [invite.code, invite]));
    for (const invite of next) {
      const known = before.get(invite.code);
      if (known) credit(gains, invite.inviterId, invite.uses - known.uses);
      else if (invite.createdAt !== null && invite.createdAt > prevSnapshotAt) credit(gains, invite.inviterId, invite.uses);
    }
  }
  return { gains, snapshot: next.map((invite) => ({ ...invite })) };
}

/**
 * Discord deletes a limited invite the moment its last use happens, and
 * says only "deleted". When the last snapshot showed exactly one use left
 * and it hadn't expired, that last use is by far the likeliest reason, so it
 * is credited (a moderator deleting such an invite by hand is miscounted as
 * a use; rare, and the copy says it counts uses).
 */
export function usedUpOnDelete(last: InviteState | null | undefined, now: number): boolean {
  if (!last || !last.inviterId || last.maxUses <= 0) return false;
  if (last.expiresAt !== null && last.expiresAt <= now) return false;
  return last.uses === last.maxUses - 1;
}
