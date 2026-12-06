import { ContainerBuilder, type Message, MessageFlags, type SendableChannels } from "discord.js";
import { type ClipId, CLIPS, clipUrl } from "../shared/clips";
import { i18n } from "../utils/i18n";

/** Discord's "Invalid Form Body": what a media URL it refuses comes back as. */
const INVALID_FORM_BODY = 50035;

/** Appends the clip as a one-item media gallery, captioned (alt text) in the current language. */
export function addClip(container: ContainerBuilder, id: ClipId): ContainerBuilder {
  return container.addMediaGalleryComponents((gallery) =>
    gallery.addItems((item) => item.setURL(clipUrl(id)).setDescription(i18n.__(CLIPS[id].captionKey)))
  );
}

/**
 * Sends a Components V2 card with its clip; if Discord rejects the payload
 * (50035, e.g. the media URL), sends the same card without it so the message
 * itself never gets lost. Never pings.
 */
export async function sendWithClipFallback(
  channel: Pick<SendableChannels, "send">,
  build: (withClip: boolean) => ContainerBuilder,
  extra: Record<string, unknown> = {}
): Promise<Message> {
  const payload = (withClip: boolean) => ({
    ...extra,
    components: [build(withClip)],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] }
  });
  try {
    return await channel.send(payload(true) as any);
  } catch (error) {
    if ((error as { code?: unknown })?.code !== INVALID_FORM_BODY) throw error;
    console.warn("[Clips] Card refused with its clip, resending without:", (error as Error)?.message ?? error);
    return channel.send(payload(false) as any);
  }
}
