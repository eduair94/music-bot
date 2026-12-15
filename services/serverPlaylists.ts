import { Guild, GuildMember, User } from "discord.js";
import { logAction } from "../utils/actionLog";
import { i18n } from "../utils/i18n";
import { isServerAdmin, permissionConfigFor } from "../utils/permissions";
import { collectionService, type NewCollectionTrack } from "./collection";
import { collectionLimitRefusal } from "./collectionLimits";
import { GuildSettingsService } from "./guildSettings";

/**
 * Server playlists: collections owned by a server instead of a person, run
 * by its DJs (/playlists). They are ordinary collection documents whose
 * owner key is "guild:<guildId>", so the collection service, views and the
 * Play / Add to queue buttons work on them unchanged.
 *
 * Anyone in the server can list, view, play and copy them. Creating,
 * editing and deleting needs a DJ role from the server's permission rules,
 * or server admin rights (owner, Manage Server, or the admin role in
 * /settings).
 */

const PREFIX = "guild:";

export function serverOwnerKey(guildId: string): string {
  return `${PREFIX}${guildId}`;
}

export function isServerOwnerKey(ownerKey: string): boolean {
  return ownerKey.startsWith(PREFIX);
}

/** The guild id behind a server owner key, or null for a personal collection. */
export function guildOfOwnerKey(ownerKey: string): string | null {
  return isServerOwnerKey(ownerKey) ? ownerKey.slice(PREFIX.length) : null;
}

/** May this member create, edit or delete the server's playlists? */
export async function canManageServerPlaylists(member: GuildMember): Promise<boolean> {
  const settings = await GuildSettingsService.getInstance().getSettings(member.guild.id);
  if (isServerAdmin(member, settings.adminRoleId)) return true;
  const config = await permissionConfigFor(member.guild.id);
  return config.djRoles.some((roleId) => member.roles.cache.has(roleId));
}

export type ServerPlaylistSave = { ok: true; name: string; count: number } | { ok: false; reason: "limit"; message: string };

/**
 * Save `tracks` as the server playlist `name` (replacing its songs when it
 * exists) and note it in the server's action log. Refuses a new playlist
 * past the limit for this member (collectionLimitRefusal words why). The caller checks who may (canManageServerPlaylists).
 * Used by /playlists save and the ended player card's "Save as server playlist".
 */
export async function saveServerPlaylist(guild: Guild, user: User, name: string, tracks: NewCollectionTrack[]): Promise<ServerPlaylistSave> {
  const owner = serverOwnerKey(guild.id);
  const existing = await collectionService.getByName(owner, name);
  const full = existing ? null : await collectionLimitRefusal(owner, user.id);
  if (full) return { ok: false, reason: "limit", message: full };
  const saved = await collectionService.saveTracks(owner, name, tracks);
  await logAction(guild, user, "playlists", () => i18n.__mf("playlists.log.save", { name }));
  return { ok: true, name, count: saved.tracks.length };
}

/** `base`, or `base (2)`, `base (3)`… : the first name no server playlist uses yet. */
export async function freeServerPlaylistName(guildId: string, base: string): Promise<string> {
  const owner = serverOwnerKey(guildId);
  const name = base.slice(0, 95);
  if (!(await collectionService.getByName(owner, name))) return name;
  for (let n = 2; n < 100; n++) {
    const candidate = `${name} (${n})`;
    if (!(await collectionService.getByName(owner, candidate))) return candidate;
  }
  return `${name} (${Date.now().toString(36)})`;
}
