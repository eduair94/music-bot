import webpush from "web-push";
import { isPushEndpointAllowed } from "../../shared/releases";
import type { PushPayload, PushResult } from "./notifier";
import type { PushSubRecord } from "./types";

export type PushSender = (sub: PushSubRecord, payload: PushPayload) => Promise<PushResult>;

const TTL_SECONDS = 24 * 3600;

/**
 * Web push sender, or null unless VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and
 * VAPID_SUBJECT are all set. 404/410 from the push service = the browser
 * dropped the subscription.
 */
export function createPushSender(env: NodeJS.ProcessEnv = process.env): PushSender | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  const subject = env.VAPID_SUBJECT?.trim();
  if (!publicKey || !privateKey || !subject) return null;
  const vapidDetails = { subject, publicKey, privateKey };
  return async (sub, payload) => {
    // Never POST anywhere but a browser push service; drop anything else.
    if (!isPushEndpointAllowed(sub.endpoint)) return "gone";
    try {
      await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, JSON.stringify(payload), {
        vapidDetails,
        TTL: TTL_SECONDS,
        urgency: "normal"
      });
      return "sent";
    } catch (error) {
      const status = (error as { statusCode?: number })?.statusCode;
      if (status === 404 || status === 410) return "gone";
      console.warn("[Releases] Web push failed:", status ?? (error as Error)?.message ?? error);
      return "failed";
    }
  };
}
