import type { ChannelResult, DmResult, PushPayload, PushResult, ReleaseTransport } from "../../../services/releases/notifier";
import type { FeedRecord, PushSubRecord, ReleaseRecord } from "../../../services/releases/types";

/** Records every send; results come from the scripted functions. */
export class FakeTransport implements ReleaseTransport {
  dms: { userId: string; releases: ReleaseRecord[]; locale: string | null }[] = [];
  posts: { feed: FeedRecord; releases: ReleaseRecord[] }[] = [];
  pushes: { sub: PushSubRecord; payload: PushPayload }[] = [];
  dmResult: (userId: string) => DmResult = () => "sent";
  channelResult: (feed: FeedRecord) => ChannelResult = () => "sent";
  pushResult: (sub: PushSubRecord) => PushResult = () => "sent";

  async sendDM(userId: string, releases: ReleaseRecord[], locale: string | null): Promise<DmResult> {
    this.dms.push({ userId, releases, locale });
    return this.dmResult(userId);
  }

  async sendChannel(feed: FeedRecord, releases: ReleaseRecord[]): Promise<ChannelResult> {
    this.posts.push({ feed, releases });
    return this.channelResult(feed);
  }

  async sendPush(sub: PushSubRecord, payload: PushPayload): Promise<PushResult> {
    this.pushes.push({ sub, payload });
    return this.pushResult(sub);
  }
}
