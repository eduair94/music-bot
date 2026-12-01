/**
 * Permission editor vocabulary: the three modes as festival wristbands, and
 * helpers to normalise, compare and describe a PermissionConfig. Pure; no
 * React. Group names, mode names and every sentence are translated where
 * they render (`permissions.*` in messages/en/permissions.json).
 */
// Relative import keeps this module loadable by vitest (no "@/" alias there).
import { GROUPS } from "../../../lib/dash/types";
import type { Group, GroupRule, GuildRole, PermissionConfig, RuleMode } from "../../../lib/dash/types";

export interface ModeInfo {
  mode: RuleMode;
  band: string;
  color: string;
  on: string;
  tint: string;
}

/** Wristband colours: yellow general admission, blue DJ, red crew. */
export const MODES: ModeInfo[] = [
  { mode: "everyone", band: "/dash/band-yellow.webp", color: "#f5b700", on: "#151515", tint: "#f6e5b0" },
  { mode: "dj", band: "/dash/band-blue.webp", color: "#2a5bd7", on: "#ffffff", tint: "#d5dff5" },
  { mode: "admins", band: "/dash/band-red.webp", color: "#e8402a", on: "#ffffff", tint: "#f7d9cf" },
];

export const MODE: Record<RuleMode, ModeInfo> = Object.fromEntries(MODES.map((m) => [m.mode, m])) as Record<RuleMode, ModeInfo>;

export const MODE_RANK: Record<RuleMode, number> = { everyone: 0, dj: 1, admins: 2 };

function defaultRule(group: Group): GroupRule {
  return { mode: group === "settings" ? "admins" : "everyone", allowRoles: [], denyRoles: [], allowUsers: [], denyUsers: [] };
}

const uniq = (a: unknown): string[] => (Array.isArray(a) ? Array.from(new Set(a.filter((x): x is string => typeof x === "string"))) : []);

/** Fill gaps so the editor always has every group, list and option. */
export function normalize(input: Partial<PermissionConfig> | null | undefined): PermissionConfig {
  const c = input ?? {};
  const groups = {} as Record<Group, GroupRule>;
  for (const g of GROUPS) {
    const r = (c.groups?.[g] ?? {}) as Partial<GroupRule>;
    const base = defaultRule(g);
    groups[g] = {
      mode: r.mode === "everyone" || r.mode === "dj" || r.mode === "admins" ? r.mode : base.mode,
      allowRoles: uniq(r.allowRoles),
      denyRoles: uniq(r.denyRoles),
      allowUsers: uniq(r.allowUsers),
      denyUsers: uniq(r.denyUsers),
    };
  }
  const vs = c.options?.voteSkip;
  const instanceChannels: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(c.instanceChannels ?? {})) instanceChannels[k] = uniq(v);
  return {
    djRoles: uniq(c.djRoles),
    groups,
    options: {
      requesterCanSkipOwn: Boolean(c.options?.requesterCanSkipOwn),
      aloneIsDj: Boolean(c.options?.aloneIsDj),
      voteSkip: {
        enabled: Boolean(vs?.enabled),
        percentage: clampPct(typeof vs?.percentage === "number" ? vs.percentage : 50),
      },
    },
    instanceChannels,
  };
}

export function clampPct(n: number): number {
  return Math.min(100, Math.max(10, Math.round(n)));
}

/** Stable comparison key: order-insensitive lists, empty channel scopes dropped. */
export function configKey(c: PermissionConfig): string {
  const sort = (a: string[]) => [...a].sort();
  const groups = GROUPS.map((g) => {
    const r = c.groups[g];
    return [g, r.mode, sort(r.allowRoles), sort(r.denyRoles), sort(r.allowUsers), sort(r.denyUsers)];
  });
  const channels = Object.entries(c.instanceChannels)
    .filter(([, v]) => v.length > 0)
    .map(([k, v]) => [k, sort(v)])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return JSON.stringify([sort(c.djRoles), groups, c.options, channels]);
}

/** One line of the save confirmation; rendered with `permissions.changes.*`. */
export type Change =
  | { kind: "mode"; group: Group; mode: RuleMode }
  | { kind: "exceptions"; group: Group }
  | { kind: "djRoles" }
  | { kind: "houseRules" }
  | { kind: "stageChannels" };

/** Short summary of what changed, for the save confirmation. */
export function describeChanges(before: PermissionConfig, after: PermissionConfig): Change[] {
  const out: Change[] = [];
  for (const g of GROUPS) {
    const a = before.groups[g];
    const b = after.groups[g];
    if (a.mode !== b.mode) out.push({ kind: "mode", group: g, mode: b.mode });
    const lists: (keyof GroupRule)[] = ["allowRoles", "denyRoles", "allowUsers", "denyUsers"];
    if (lists.some((k) => JSON.stringify([...(a[k] as string[])].sort()) !== JSON.stringify([...(b[k] as string[])].sort()))) {
      out.push({ kind: "exceptions", group: g });
    }
  }
  if (JSON.stringify([...before.djRoles].sort()) !== JSON.stringify([...after.djRoles].sort())) out.push({ kind: "djRoles" });
  if (JSON.stringify(before.options) !== JSON.stringify(after.options)) out.push({ kind: "houseRules" });
  const ch = (c: PermissionConfig) =>
    JSON.stringify(
      Object.entries(c.instanceChannels)
        .filter(([, v]) => v.length)
        .map(([k, v]) => [k, [...v].sort()])
        .sort(),
    );
  if (ch(before) !== ch(after)) out.push({ kind: "stageChannels" });
  return out;
}

/** Discord role colour (0 = none) as CSS. */
export function roleColor(role: Pick<GuildRole, "color"> | undefined): string {
  if (!role || !role.color) return "#8a8378";
  return `#${role.color.toString(16).padStart(6, "0")}`;
}

/** Roles a member can actually hold, highest first, without @everyone. */
export function pickableRoles(roles: GuildRole[], guildId: string): GuildRole[] {
  return roles.filter((r) => r.id !== guildId && r.name !== "@everyone").sort((a, b) => b.position - a.position);
}

/**
 * Who may change the permissions: the settings wristband plus the roles on
 * its allow list ("Only admins (Manage Server or the admin role) and @Mods
 * can change these."). Rendered with `permissions.whoCanChange.*`.
 */
export function whoCanChange(c: PermissionConfig): { mode: RuleMode; roleIds: string[] } {
  const r = c.groups.settings;
  return { mode: r.mode, roleIds: r.mode === "everyone" ? [] : r.allowRoles };
}

/**
 * "a, b and c" / "a, b or c" in the viewer's language. English uses the
 * en-GB list style, which has no serial comma, as the copy always had.
 */
export function formatList(locale: string, items: string[], type: "conjunction" | "disjunction" | "unit" = "conjunction"): string {
  const lf = new Intl.ListFormat(locale === "en" ? "en-GB" : locale, type === "unit" ? { type, style: "short" } : { type });
  return lf.format(items);
}

export const USER_ID = /^\d{17,20}$/;
