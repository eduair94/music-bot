/**
 * Shapes shared by every site-assistant tool: what a tool is, what it returns,
 * what it may touch (`ToolDeps`) and who is asking (`ToolContext`).
 *
 * Types only. The server modules behind `ToolDeps` are `server-only`, so they
 * are imported with `import type` and never reach a test at runtime.
 */

import type { LivePlaybackState } from "../../../../../shared/fleet";
import type { PermissionConfig } from "../../../../../shared/permissions";
import type { CollectionResult, CollectionSummary, TrackInput } from "../../collections";
import type { CommandPlan } from "../../dashboard-commands";
import type { GuildAccess } from "../../guild-access";
import type { PatchOutcome } from "../../guild-settings";
import type { PublicStats } from "../../public-stats-shape";
import type { CommandOutcome } from "../../run-dashboard-command";
import type { AssistantEvent } from "../sse";

export type ToolKind = "knowledge" | "read" | "act" | "confirm" | "navigate";

/** Member and settings gates are checked inside the tool, with the server's own rules. */
export type ToolAuth = "anyone" | "session";

export type ToolErrorCode =
  | "sign_in_required"
  | "not_in_server"
  | "not_allowed"
  | "bot_offline"
  | "invalid"
  | "not_found"
  | "failed"
  | "timeout";

export interface ToolResult {
  ok: boolean;
  /** One plain sentence the model can relay. */
  summary: string;
  data?: unknown;
  error?: ToolErrorCode;
  /** Set when a Confirm card is on screen and nothing has happened yet. */
  status?: "awaiting_confirmation";
}

export interface ToolContext {
  /** The signed-in Discord member, or null for an anonymous visitor. */
  user: { id: string; name: string } | null;
  /** The server whose dashboard page the visitor is on, if any. */
  currentGuildId: string | null;
  emit(event: AssistantEvent): void;
  signal: AbortSignal;
}

/** What a confirm tool wants shown, plus the exact arguments the Confirm button will run. */
export interface Prepared<I> {
  card: { title: string; lines: string[] };
  args: I;
}

export interface ServerSummary {
  id: string;
  name: string;
  hasBypass: boolean;
  canManage: boolean;
}

export interface ToolDeps {
  /** Throws `{ status, message, details? }` (a `GuildAccessError`) when the member has no access. */
  resolveAccess(guildId: string): Promise<GuildAccess>;
  listServers(): Promise<ServerSummary[]>;
  readPlayback(guildId: string, instance: number): Promise<LivePlaybackState | null>;
  aloneWithAnyInstance(access: GuildAccess): Promise<boolean>;
  runCommand(access: GuildAccess, command: string, params: Record<string, unknown>, instance?: number): Promise<CommandOutcome>;
  previewCommand(access: GuildAccess, command: string, params: Record<string, unknown>, instance?: number): Promise<CommandPlan>;
  settingsDocument(access: GuildAccess): Record<string, unknown>;
  applySettings(access: GuildAccess, changes: Record<string, unknown>): Promise<PatchOutcome>;
  guildRoles(guildId: string): Promise<{ id: string; name: string }[]>;
  savePermissionConfig(access: GuildAccess, config: PermissionConfig): Promise<void>;
  collections: {
    list(userId: string): Promise<CollectionSummary[]>;
    get(userId: string, id: string): Promise<{ id: string; name: string; tracks: { title: string; author: string; url: string }[] } | null>;
    create(userId: string, name: string): Promise<CollectionResult<CollectionSummary>>;
    rename(userId: string, id: string, name: string): Promise<CollectionResult<CollectionSummary>>;
    remove(userId: string, id: string): Promise<CollectionResult<true>>;
    addTracks(userId: string, id: string, tracks: TrackInput[]): Promise<CollectionResult<{ tracksAdded: number; totalTracks: number }>>;
    removeTracks(userId: string, id: string, indexes: number[]): Promise<CollectionResult<{ removedCount: number; totalTracks: number }>>;
  };
  publicStats(): Promise<PublicStats | null>;
  signConfirm(input: { userId: string; tool: string; args: unknown }): { token: string; jti: string; expiresAt: number };
}

export interface AssistantTool<I = any> {
  name: string;
  kind: ToolKind;
  auth: ToolAuth;
  /** Chip text while the tool runs, e.g. "Skipping". */
  label: string;
  /** Written for the model. */
  description: string;
  /** Strict-safe JSON schema: only type, properties, required, items, enum, description, additionalProperties:false. */
  inputSchema: Record<string, unknown>;
  /** Default 8000. */
  timeoutMs?(input: I): number;
  /** Bounds are enforced here, not in the schema. */
  parse(input: unknown): { ok: true; value: I } | { ok: false; error: string };
  /** Default: `kind === "confirm"`. */
  needsConfirm?(input: I): boolean;
  /** Runs instead of `execute` when `needsConfirm`: a `ToolResult` is returned as is, a `Prepared` becomes a Confirm card. */
  prepare?(input: I, ctx: ToolContext, deps: ToolDeps): Promise<Prepared<I> | ToolResult>;
  execute(input: I, ctx: ToolContext, deps: ToolDeps): Promise<ToolResult>;
}
