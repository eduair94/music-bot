import { SITE_URL } from "../../shared/links";
import { deliveryKind, filterAllows, MAX_PUSH_SUBSCRIPTIONS, type DeliveryTarget, type FeedErrorCode } from "../../shared/releases";
import type { DeliveryRecord, FeedRecord, PushSubRecord, ReleaseRecord, ReleaseStore } from "./types";
import { releaseRecordFor, type DetectedRelease, type ReleaseSink } from "./watcher";

export interface PushPayload {
  title: string;
  body: string;
  icon: string | null;
  url: string;
  tag: string;
}

export type DmResult = "sent" | "blocked" | "failed";
export type ChannelResult = "sent" | "failed" | FeedErrorCode;
export type PushResult = "sent" | "gone" | "failed";

/** How alerts leave the bot: Discord (DM, channel) and web push. */
export interface ReleaseTransport {
  /** More than one release = one digest message. */
  sendDM(userId: string, releases: ReleaseRecord[], locale: string | null): Promise<DmResult>;
  sendChannel(feed: FeedRecord, releases: ReleaseRecord[]): Promise<ChannelResult>;
  sendPush(sub: PushSubRecord, payload: PushPayload): Promise<PushResult>;
}

export const CHANNEL_DIGEST_THRESHOLD = 4;

export interface NotifySummary {
  users: number;
  channels: number;
  dmBlocked: number;
  channelErrors: number;
  pushSent: number;
}

const TYPE_LABEL: Record<ReleaseRecord["type"], string> = { ALBUM: "album", SINGLE: "single", EP: "EP", COMPILATION: "compilation" };

function headline(release: ReleaseRecord): string {
  if (release.kind === "prerelease") return "Coming soon";
  if (release.kind === "feature") return "New feature";
  return `New ${TYPE_LABEL[release.type] ?? "release"}`;
}

function artistNames(release: ReleaseRecord): string {
  return release.artists.map((a) => a.name).join(", ");
}

/** Notification text for web push (English; the page it opens is localized). */
export function pushPayloadFor(releases: ReleaseRecord[]): PushPayload {
  if (releases.length === 1) {
    const [release] = releases;
    const who = artistNames(release);
    return {
      title: who ? `${headline(release)} · ${who}` : headline(release),
      body: release.name,
      icon: release.cover.medium ?? release.cover.large ?? release.cover.small,
      url: release.url,
      tag: `release:${release.id}`
    };
  }
  const body = releases.map((r) => (artistNames(r) ? `${r.name} (${artistNames(r)})` : r.name)).join(", ");
  return {
    title: `${releases.length} new releases`,
    body: body.length > 180 ? `${body.slice(0, 177)}…` : body,
    icon: releases[0]?.cover.medium ?? null,
    url: `${SITE_URL}/releases`,
    tag: releases.map((r) => r.id).sort().join(",").slice(0, 200)
  };
}

/** All in one message at the threshold, otherwise one message per release. */
function chunks(releases: ReleaseRecord[], threshold: number): ReleaseRecord[][] {
  return releases.length >= threshold ? [releases] : releases.map((r) => [r]);
}

const errorText = (error: unknown) => (error as Error)?.message ?? String(error);

/**
 * Turns detected releases into alerts: one per recipient (user or feed
 * channel), whatever the number of followed artists on the release.
 * `insertDelivery` is the dedupe gate, so a repeated call sends nothing.
 */
export class ReleaseNotifier implements ReleaseSink {
  constructor(private readonly deps: { store: ReleaseStore; transport: ReleaseTransport; now?: () => Date }) {}

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  async notify(detected: DetectedRelease[]): Promise<NotifySummary> {
    const { store } = this.deps;
    const now = this.now();
    const perUser = new Map<string, ReleaseRecord[]>();
    const perChannel = new Map<string, { feed: FeedRecord; releases: ReleaseRecord[] }>();

    for (const detection of detected) {
      const release: ReleaseRecord = { ...releaseRecordFor(detection), detectedAt: now };
      // A feature is news only for followers of the featured artist; the other
      // artists' followers hear about it as that artist's own release.
      const follows = await store.followersOf(release.kind === "feature" ? [detection.artistId] : release.artistIds);
      for (const follow of follows) {
        if (follow.muted || !filterAllows(follow.filters, release, release.kind)) continue;
        let target: DeliveryTarget;
        let feed: FeedRecord | null = null;
        if (follow.ownerType === "user") {
          target = `user:${follow.ownerId}`;
        } else {
          feed = await store.getFeed(follow.ownerId);
          if (!feed?.enabled || !feed.channelId) continue;
          target = `channel:${feed.channelId}`;
        }
        if (!(await store.insertDelivery({ releaseId: release.id, kind: deliveryKind(release.kind), target, status: {} }, now))) continue;
        if (feed) {
          const entry = perChannel.get(feed.channelId!) ?? { feed, releases: [] };
          entry.releases.push(release);
          perChannel.set(feed.channelId!, entry);
        } else {
          const list = perUser.get(follow.ownerId) ?? [];
          list.push(release);
          perUser.set(follow.ownerId, list);
        }
      }
    }

    const summary: NotifySummary = { users: perUser.size, channels: perChannel.size, dmBlocked: 0, channelErrors: 0, pushSent: 0 };
    for (const [userId, releases] of perUser) {
      try {
        await this.deliverToUser(userId, releases, now, summary);
      } catch (error) {
        console.error(`[Releases] Delivery to user ${userId} failed:`, errorText(error));
      }
    }
    for (const { feed, releases } of perChannel.values()) {
      try {
        await this.deliverToChannel(feed, releases, now, summary);
      } catch (error) {
        console.error(`[Releases] Delivery to channel ${feed.channelId} failed:`, errorText(error));
      }
    }
    return summary;
  }

  private async setStatus(releases: ReleaseRecord[], target: DeliveryTarget, status: DeliveryRecord["status"]): Promise<void> {
    for (const release of releases) {
      await this.deps.store.setDeliveryStatus(release.id, deliveryKind(release.kind), target, status).catch(() => {});
    }
  }

  private async deliverToUser(userId: string, releases: ReleaseRecord[], now: Date, summary: NotifySummary): Promise<void> {
    const { store, transport } = this.deps;
    const target: DeliveryTarget = `user:${userId}`;
    const prefs = await store.getPrefs(userId);
    const groups = chunks(releases, prefs.digestThreshold);

    if (prefs.dm) {
      let blocked = false;
      let sent = false;
      for (const group of groups) {
        let result: DmResult;
        try {
          result = await transport.sendDM(userId, group, prefs.locale);
        } catch (error) {
          console.warn(`[Releases] DM to ${userId} failed:`, errorText(error));
          result = "failed";
        }
        if (result === "blocked") blocked = true;
        if (result === "sent") sent = true;
        await this.setStatus(group, target, { dm: result });
        if (result === "blocked") break; // the rest would bounce too
      }
      if (blocked) {
        summary.dmBlocked++;
        await store.updatePrefs(userId, { dmBlockedAt: now });
      } else if (sent && prefs.dmBlockedAt) {
        await store.updatePrefs(userId, { dmBlockedAt: null });
      }
    }

    if (prefs.push) {
      const subs = (await store.pushSubscriptions(userId)).slice(0, MAX_PUSH_SUBSCRIPTIONS);
      for (const group of groups) {
        let delivered = 0;
        const payload = pushPayloadFor(group);
        for (const sub of subs) {
          let result: PushResult;
          try {
            result = await transport.sendPush(sub, payload);
          } catch (error) {
            console.warn(`[Releases] Push to ${userId} failed:`, errorText(error));
            result = "failed";
          }
          if (result === "sent") {
            delivered++;
            await store.markPushSuccess(sub.endpoint).catch(() => {});
          } else if (result === "gone") {
            await store.removePushSubscription(sub.endpoint).catch(() => {});
          }
        }
        summary.pushSent += delivered;
        await this.setStatus(group, target, { push: delivered });
      }
    }
  }

  private async deliverToChannel(feed: FeedRecord, releases: ReleaseRecord[], now: Date, summary: NotifySummary): Promise<void> {
    const { store, transport } = this.deps;
    const target: DeliveryTarget = `channel:${feed.channelId}`;
    let lastError: FeedErrorCode | null = null;
    let sent = false;
    for (const group of chunks(releases, CHANNEL_DIGEST_THRESHOLD)) {
      let result: ChannelResult;
      try {
        result = await transport.sendChannel(feed, group);
      } catch (error) {
        console.warn(`[Releases] Post to ${feed.channelId} failed:`, errorText(error));
        result = "failed";
      }
      await this.setStatus(group, target, { channel: result });
      if (result === "sent") sent = true;
      else if (result !== "failed") {
        lastError = result;
        break; // a permission problem fails every post
      }
    }
    if (lastError) {
      summary.channelErrors++;
      await store.upsertFeed(feed.guildId, { lastError: { code: lastError, at: now } });
    } else if (sent) {
      await store.upsertFeed(feed.guildId, { lastError: null, lastPostAt: now });
    }
  }
}
