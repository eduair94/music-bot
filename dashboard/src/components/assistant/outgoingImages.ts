/**
 * Puts the pictures into the messages of a request. The newest images of the
 * conversation go, up to the server's cap; for the rest, and for any that is
 * not in this browser (a chat continued on another device), the model gets a
 * note instead, so it neither answers as if there had been no image nor doubts
 * what it said when it saw one. Pure: the pictures come in through `load`.
 */

import { MAX_IMAGE_BYTES, MAX_IMAGES_PER_MESSAGE, MAX_IMAGES_PER_REQUEST, type ImageRef } from "../../lib/assistant/images";
import { MAX_USER_CHARS, type ChatMessage } from "../../lib/assistant/validate";
import { cutEnd } from "../../lib/assistant/chat-model";

/** A message of the next request before its images are loaded. */
export interface OutgoingMessage extends Pick<ChatMessage, "role" | "content"> {
  images?: ImageRef[];
}

/** A request body as sent: images as base64, their type is for the server to find out. */
export interface WireMessage extends Pick<ChatMessage, "role" | "content"> {
  images?: string[];
}

/** On an earlier question: the answer after it was given with the image in view. */
const SEEN = "[An image was attached here. You saw it when you answered, but it is not attached again.]";
const MISSING = "[An image was attached here, but it is not available.]";
/** The longest a request's text can grow with these notes: one per question. */
export const IMAGE_NOTES_CHARS = 500;

export async function base64Of(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  // In pieces: one call with every byte as an argument overflows the stack.
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export async function attachImages(messages: OutgoingMessage[], load: (id: string) => Promise<Blob | null>): Promise<WireMessage[]> {
  let room = MAX_IMAGES_PER_REQUEST;
  const out: WireMessage[] = [];
  const question = messages[messages.length - 1];
  // Newest first, so the question being asked never loses its images to older ones.
  for (const message of [...messages].reverse()) {
    const { role, content, images } = message;
    if (!images?.length) {
      out.unshift({ role, content });
      continue;
    }
    const chosen = room > 0 ? images.slice(-Math.min(room, MAX_IMAGES_PER_MESSAGE)) : [];
    const blobs = await Promise.all(chosen.map((image) => load(image.id)));
    const found = blobs.filter((b): b is Blob => b !== null && b.size > 0 && b.size <= MAX_IMAGE_BYTES);
    const note = found.length === images.length ? "" : message === question ? MISSING : SEEN;
    room -= found.length;
    out.unshift({
      role,
      content: note ? `${cutEnd(content, MAX_USER_CHARS - note.length - 1)} ${note}` : content,
      ...(found.length ? { images: await Promise.all(found.map(base64Of)) } : {}),
    });
  }
  return out;
}
