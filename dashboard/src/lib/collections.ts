import crypto from "crypto";
import mongoose from "mongoose";
import { Collection, type ICollection, type ICollectionTrack } from "./models/Collection";
import { connectToDatabase } from "./mongodb";

/**
 * A user's collections (playlists), shared by the /api/collections routes and
 * the site assistant: same checks, same messages, same writes.
 *
 * Every function connects to the database itself and scopes its queries to the
 * given Discord id. Expected outcomes come back as a CollectionResult; anything
 * unexpected (database down, duplicate key race) throws, so callers answer 500.
 */

export type CollectionResult<T> =
  | { ok: true; value: T }
  | { ok: false; status: 400 | 404; error: string };

export interface CollectionSummary {
  id: string;
  name: string;
  trackCount: number;
}

export interface TrackInput {
  title: string;
  author?: string;
  url: string;
  /** Seconds. */
  duration?: number;
  thumbnail?: string;
}

const NOT_FOUND = "Collection not found";
const DUPLICATE_NAME = "A collection with this name already exists";

function fail(status: 400 | 404, error: string): { ok: false; status: 400 | 404; error: string } {
  return { ok: false, status, error };
}

/** The message to show for an unusable collection name, or null when it is fine. */
export function collectionNameError(name: unknown): string | null {
  if (!name || typeof name !== "string" || name.trim().length === 0) {
    return "Collection name is required";
  }
  if (name.length > 100) {
    return "Collection name must be 100 characters or less";
  }
  return null;
}

/** True for a string Mongo can use as a collection _id (anything else would be a CastError). */
export function isCollectionId(id: unknown): id is string {
  return typeof id === "string" && mongoose.isValidObjectId(id);
}

/** Every collection of the user with its tracks, newest change first (what the dashboard lists). */
export async function listCollectionDocs(userId: string) {
  await connectToDatabase();
  return Collection.find({ userId }).sort({ updatedAt: -1 }).lean();
}

/** Name and track count of each collection of the user, newest change first. */
export async function listCollections(userId: string): Promise<CollectionSummary[]> {
  await connectToDatabase();
  const rows = await Collection.aggregate<{ _id: mongoose.Types.ObjectId; name: string; trackCount: number }>([
    { $match: { userId } },
    { $sort: { updatedAt: -1 } },
    { $project: { name: 1, trackCount: { $size: { $ifNull: ["$tracks", []] } } } },
  ]);
  return rows.map((r) => ({ id: String(r._id), name: r.name, trackCount: r.trackCount }));
}

/** One collection of the user (a full document, so it can be changed and saved), or null. */
export async function getCollection(userId: string, id: string): Promise<ICollection | null> {
  if (!isCollectionId(id)) return null;
  await connectToDatabase();
  return Collection.findOne({ _id: id, userId });
}

/** The duplicate-name message when the user already has another collection with this name. */
export async function duplicateNameError(userId: string, name: string, exceptId?: string): Promise<string | null> {
  await connectToDatabase();
  const existing = await Collection.findOne({
    userId,
    name: name.trim(),
    ...(exceptId !== undefined ? { _id: { $ne: exceptId } } : {}),
  });
  return existing ? DUPLICATE_NAME : null;
}

export async function createCollection(
  userId: string,
  input: { name: unknown; description?: unknown; isPublic?: unknown; tracks?: unknown },
): Promise<CollectionResult<ICollection>> {
  const nameError = collectionNameError(input.name);
  if (nameError) return fail(400, nameError);
  const name = (input.name as string).trim();

  const duplicate = await duplicateNameError(userId, name);
  if (duplicate) return fail(400, duplicate);

  const description = typeof input.description === "string" ? input.description.trim() : "";
  const collection = await Collection.create({
    userId,
    name,
    description,
    isPublic: input.isPublic || false,
    tracks: (input.tracks || []) as ICollectionTrack[],
    shareCode: input.isPublic ? crypto.randomBytes(6).toString("hex") : undefined,
  });
  return { ok: true, value: collection };
}

export async function renameCollection(
  userId: string,
  id: string,
  name: unknown,
): Promise<CollectionResult<ICollection>> {
  const nameError = collectionNameError(name);
  if (nameError) return fail(400, nameError);

  const collection = await getCollection(userId, id);
  if (!collection) return fail(404, NOT_FOUND);

  const trimmed = (name as string).trim();
  const duplicate = await duplicateNameError(userId, trimmed, id);
  if (duplicate) return fail(400, duplicate);

  collection.name = trimmed;
  await collection.save();
  return { ok: true, value: collection };
}

export async function deleteCollection(userId: string, id: string): Promise<CollectionResult<true>> {
  if (!isCollectionId(id)) return fail(404, NOT_FOUND);
  await connectToDatabase();
  const result = await Collection.deleteOne({ _id: id, userId });
  if (result.deletedCount === 0) return fail(404, NOT_FOUND);
  return { ok: true, value: true };
}

export async function addTracks(
  userId: string,
  id: string,
  tracks: TrackInput[],
): Promise<CollectionResult<{ tracksAdded: number; totalTracks: number }>> {
  const collection = await getCollection(userId, id);
  if (!collection) return fail(404, NOT_FOUND);

  if (!Array.isArray(tracks) || tracks.length === 0) return fail(400, "No tracks provided");

  for (const t of tracks) {
    if (!t?.title || !t.url) return fail(400, "Each track must have a title and url");

    collection.tracks.push({
      title: t.title,
      author: t.author || "Unknown",
      url: t.url,
      duration: t.duration || 0,
      thumbnail: t.thumbnail,
      addedAt: new Date(),
      addedBy: userId,
    });
  }

  await collection.save();
  return { ok: true, value: { tracksAdded: tracks.length, totalTracks: collection.tracks.length } };
}

export async function removeTracks(
  userId: string,
  id: string,
  sel: { indexes?: number[]; url?: string },
): Promise<CollectionResult<{ removedCount: number; totalTracks: number }>> {
  const collection = await getCollection(userId, id);
  if (!collection) return fail(404, NOT_FOUND);

  let removedCount = 0;

  if (sel.indexes && Array.isArray(sel.indexes)) {
    // Highest index first so earlier removals do not shift the later ones.
    const sortedIndexes = [...sel.indexes].sort((a, b) => b - a);
    for (const index of sortedIndexes) {
      if (index >= 0 && index < collection.tracks.length) {
        collection.tracks.splice(index, 1);
        removedCount++;
      }
    }
  } else if (sel.url) {
    const originalLength = collection.tracks.length;
    collection.tracks = collection.tracks.filter((t) => t.url !== sel.url);
    removedCount = originalLength - collection.tracks.length;
  }

  await collection.save();
  return { ok: true, value: { removedCount, totalTracks: collection.tracks.length } };
}
