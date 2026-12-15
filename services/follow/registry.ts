/**
 * Members a listen-along session follows on this instance, as "<guildId>:<userId>".
 * Kept apart from the service so the gateway's presence cache filter
 * (utils/gateway.ts) can read it without loading the player.
 */
const followed = new Set<string>();
const key = (guildId: string, userId: string) => `${guildId}:${userId}`;

export function markFollowed(guildId: string, userId: string): void {
  followed.add(key(guildId, userId));
}

export function unmarkFollowed(guildId: string, userId: string): void {
  followed.delete(key(guildId, userId));
}

export function isFollowed(guildId: string, userId: string): boolean {
  return followed.has(key(guildId, userId));
}
