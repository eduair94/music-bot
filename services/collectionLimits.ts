import { i18n } from "../utils/i18n";
import { hasPremiumFeature } from "../utils/premiumCheck";
import { collectionService, FOUNDER_MAX_COLLECTIONS, MAX_COLLECTIONS_PER_USER } from "./collection";
import { isServerOwnerKey } from "./serverPlaylists";

/** How many collections `actorId` may have (personal) or create for a server. */
export async function collectionLimitFor(actorId: string): Promise<number> {
  const founder = await hasPremiumFeature(actorId, "more_playlists").catch(() => false);
  return founder ? FOUNDER_MAX_COLLECTIONS : MAX_COLLECTIONS_PER_USER;
}

/**
 * Null when `actorId` may create another collection for `ownerKey` (their
 * own id, or a server's "guild:<id>": server playlists count per server and
 * the limit is that of the member creating one), else what to tell them.
 */
export async function collectionLimitRefusal(ownerKey: string, actorId: string): Promise<string | null> {
  const [limit, count] = await Promise.all([collectionLimitFor(actorId), collectionService.getCollectionCount(ownerKey)]);
  if (count < limit) return null;
  const key = isServerOwnerKey(ownerKey) ? "playlists.limitReachedMax" : "collections.create.limitReachedMax";
  const lines = [i18n.__mf(key, { max: limit })];
  if (limit < FOUNDER_MAX_COLLECTIONS) lines.push(i18n.__mf("collections.limitFounder", { max: FOUNDER_MAX_COLLECTIONS }));
  return lines.join(" ");
}
