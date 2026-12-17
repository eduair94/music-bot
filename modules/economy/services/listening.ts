import { onActivity } from "../../../structs/activityEvents";
import { recordListening } from "./quests";

/**
 * Listening quests: every minute heard with Bypass and every requested song
 * that starts counts toward "listen" and "request" quests. Fed by the
 * neutral activity events (structs/activityEvents.ts), so core music never
 * imports the economy. Attached on every bot (the module's everyInstance
 * hook): the tracker sends each person's minute once fleet-wide. Only people with an economy account are
 * counted (no account is opened for listening alone).
 */

let attached = false;

export function attachListeningQuests(): void {
  if (attached) return;
  attached = true;
  onActivity("listenMinute", async ({ userIds }) => {
    await Promise.all(userIds.map((userId) => recordListening(userId, "listen", 1)));
  });
  onActivity("songRequested", ({ userId }) => recordListening(userId, "request", 1));
}
