/**
 * Request validator for the assistant chat route.
 *
 * The browser sends the whole (already trimmed) history on every turn, so this
 * is the only place that bounds what reaches the model. Pure: no `server-only`,
 * no `@/` imports. Unknown keys are dropped; text is kept exactly as sent.
 */

import { MAX_IMAGES_PER_MESSAGE, MAX_IMAGES_PER_REQUEST, readImage, type ChatImage } from "./images";
import { isLocale, type Locale } from "../../i18n/locales";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  /** Only on a question: what the visitor attached to it. */
  images?: ChatImage[];
}

export interface ChatRequest {
  messages: ChatMessage[];
  /** `locale`: the page's language, so the model answers in it; absent (or unknown) means "follow the visitor". */
  context: { path: string; locale?: Locale };
}

export const MAX_MESSAGES = 20;
export const MAX_USER_CHARS = 1000;
export const MAX_ASSISTANT_CHARS = 1500;
export const MAX_TOTAL_CHARS = 12_000;

/** Same-origin pathname only: no query, no hash, no scheme, no backslash. */
const PATH_RE = /^\/[\w\-/.%]{0,199}$/;

type Result = { ok: true; value: ChatRequest } | { ok: false; error: string };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const fail = (error: string): Result => ({ ok: false, error });

export function parseChatRequest(body: unknown): Result {
  if (!isRecord(body)) return fail("Request body must be a JSON object.");

  const { messages: rawMessages, context: rawContext } = body;
  if (!Array.isArray(rawMessages)) return fail("`messages` must be an array.");
  if (rawMessages.length < 1 || rawMessages.length > MAX_MESSAGES) {
    return fail(`\`messages\` must hold between 1 and ${MAX_MESSAGES} entries.`);
  }

  const messages: ChatMessage[] = [];
  let total = 0;
  let imageCount = 0;
  for (let i = 0; i < rawMessages.length; i++) {
    const m = rawMessages[i];
    if (!isRecord(m)) return fail(`Message ${i + 1} must be an object.`);
    const role = i % 2 === 0 ? "user" : "assistant";
    if (m.role !== role) return fail(`Message ${i + 1} must have role "${role}" (roles alternate, starting with "user").`);
    const content = m.content;
    if (typeof content !== "string") return fail(`Message ${i + 1} must have text content.`);
    if (role === "user") {
      if (content.trim().length === 0) return fail(`Message ${i + 1} is empty.`);
      if (content.length > MAX_USER_CHARS) return fail(`Message ${i + 1} is longer than ${MAX_USER_CHARS} characters.`);
    } else if (content.length > MAX_ASSISTANT_CHARS) {
      return fail(`Message ${i + 1} is longer than ${MAX_ASSISTANT_CHARS} characters.`);
    }
    total += content.length;
    if (total > MAX_TOTAL_CHARS) return fail(`The conversation is longer than ${MAX_TOTAL_CHARS} characters.`);

    if (m.images === undefined) {
      messages.push({ role, content });
      continue;
    }
    if (role !== "user" || !Array.isArray(m.images) || m.images.length > MAX_IMAGES_PER_MESSAGE) {
      return fail(`Message ${i + 1} may carry up to ${MAX_IMAGES_PER_MESSAGE} images, from the user only.`);
    }
    imageCount += m.images.length;
    if (imageCount > MAX_IMAGES_PER_REQUEST) return fail(`The conversation may carry up to ${MAX_IMAGES_PER_REQUEST} images.`);
    const images = m.images.map(readImage);
    if (!images.every((image) => image !== null)) return fail(`Message ${i + 1} has an image that is too large or is not a JPEG, PNG, WebP or GIF.`);
    messages.push(images.length ? { role, content, images } : { role, content });
  }

  // Roles alternate starting with `user`, so a history that ends on `user` has an odd length.
  if (messages.length % 2 === 0) return fail("The last message must come from the user.");

  if (!isRecord(rawContext)) return fail("`context` must be an object.");
  const path = rawContext.path;
  if (typeof path !== "string" || !PATH_RE.test(path)) return fail("`context.path` must be a site path such as /commands.");

  // Optional and never a reason to refuse a turn: an unknown value is just dropped.
  const locale = isLocale(rawContext.locale) ? rawContext.locale : undefined;

  return { ok: true, value: { messages, context: locale ? { path, locale } : { path } } };
}
