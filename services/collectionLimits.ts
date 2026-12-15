import { i18n } from "../utils/i18n";
import { hasPremiumFeature } from "../utils/premiumCheck";
import { collectionLimit, FOUNDER_MAX_COLLECTIONS } from "../shared/collectionLimits";
import { collectionService } from "./collection";
import { isServerOwnerKey } from "./serverPlaylists";

/** How many collections `actorId` may have (personal) or create for a server. */
export async function collectionLimitFor(actorId: string): Promise<number> {
  return collectionLimit(await hasPremiumFeature(actorId, "more_playlists").catch(() => false));
}

/**
 * Null when `actorId` may create another collection for `ownerKey` (their
 * own id, or a server's "guild:<id>": server playlists count per server and
 * the limit is that of the member creating one), else what to tell them.
 * Below the Founder ceiling the refusal names the count, which a Founder may
 * have taken past what others can create, and the Founder number.
 */
export async function collectionLimitRefusal(ownerKey: string, actorId: string): Promise<string | null> {
  const [limit, count] = await Promise.all([collectionLimitFor(actorId), collectionService.getCollectionCount(ownerKey)]);
  if (count < limit) return null;
  const server = isServerOwnerKey(ownerKey);
  if (limit >= FOUNDER_MAX_COLLECTIONS) {
    return i18n.__mf(server ? "playlists.limitReachedMax" : "collections.create.limitReachedMax", { max: limit });
  }
  const reached = i18n.__mf(server ? "playlists.limitReachedFree" : "collections.create.limitReachedFree", { count, max: limit });
  return `${reached} ${i18n.__mf("collections.limitFounder", { max: FOUNDER_MAX_COLLECTIONS })}`;
}
