/**
 * `navigate`: open a page of the site for the visitor.
 *
 * The allowlist lives in sitemap.ts. The tool adds the two checks it cannot
 * make: pages for signed-in members need a session, and a server page must be
 * one of the visitor's own servers. The path emitted is the normalized one the
 * allowlist returned, never the model's raw text.
 */

import { commandPageSlugs } from "../../../data/commandDocs";
import { checkNavigatePath } from "../sitemap";
import { deniedResult } from "./errors";
import type { AssistantTool } from "./types";

const MAX_PATH_CHARS = 200;
const COMMAND_SLUGS: ReadonlySet<string> = new Set(Object.values(commandPageSlugs));

export const navigateTool: AssistantTool<{ path: string }> = {
  name: "navigate",
  kind: "navigate",
  auth: "anyone",
  label: "Opening page",
  description:
    "Open a page of this website for the visitor, in their browser. Use only paths from the site map. " +
    "Pages for signed-in members ask the visitor to sign in first; server pages open only for the visitor's own servers. " +
    "Never use it for outside links.",
  inputSchema: {
    type: "object",
    properties: {
      path: { type: "string", description: 'A site path starting with "/", for example "/commands" or "/servers/<id>/settings".' },
    },
    required: ["path"],
    additionalProperties: false,
  },
  parse(input) {
    const path = (input as { path?: unknown } | null)?.path;
    if (typeof path !== "string") return { ok: false, error: "path must be a string" };
    if (path.length === 0 || path.length > MAX_PATH_CHARS) return { ok: false, error: `path must be 1 to ${MAX_PATH_CHARS} characters` };
    return { ok: true, value: { path } };
  },
  async execute({ path }, ctx, deps) {
    const check = checkNavigatePath(path, COMMAND_SLUGS);
    if (!check.ok) return deniedResult("that page is not on the site map");

    if (check.needsSignIn && !ctx.user) {
      ctx.emit({ type: "signin", reason: "Sign in with Discord to open that page." });
      return { ok: false, error: "sign_in_required", summary: "The visitor is not signed in; a sign-in prompt was shown." };
    }
    if (check.guildId) {
      const servers = await deps.listServers();
      if (!servers.some((server) => server.id === check.guildId)) return deniedResult("that is not one of the visitor's servers");
    }

    ctx.emit({ type: "navigate", path: check.path });
    return { ok: true, summary: `Opening ${check.path} for the visitor.`, data: { path: check.path } };
  },
};
