import { Model, Schema, model, models } from "mongoose";
import { RELEASE_MODELS, type ReleaseModelName } from "../shared/releaseModels";

/**
 * Release alert collections (artistfollows, trackedartists, releases,
 * releasedeliveries, releasefeeds, releaseprefs, pushsubscriptions,
 * releasejobs). Definitions live in shared/releaseModels.ts so the
 * dashboard builds the same models.
 */
function build(name: ReleaseModelName): Model<any> {
  const existing = models[name] as Model<any> | undefined;
  if (existing) return existing;
  const def = RELEASE_MODELS[name];
  const schema = new Schema(def.fields as any, { collection: def.collection, versionKey: false, id: false, timestamps: false });
  for (const index of def.indexes as { fields: Record<string, 1 | -1>; options?: object }[]) schema.index(index.fields, index.options ?? {});
  return model(name, schema);
}

export const ArtistFollowModel = build("ArtistFollow");
export const TrackedArtistModel = build("TrackedArtist");
export const ReleaseModel = build("Release");
export const ReleaseDeliveryModel = build("ReleaseDelivery");
export const ReleaseFeedModel = build("ReleaseFeed");
export const ReleasePrefsModel = build("ReleasePrefs");
export const PushSubscriptionModel = build("PushSubscription");
export const ReleaseJobModel = build("ReleaseJob");
