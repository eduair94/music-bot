import "server-only";

import { LastfmAccount } from "@/lib/models/LastfmAccount";
import { LinkedAccount } from "@/lib/models/LinkedAccount";
import { connectToDatabase } from "@/lib/mongodb";
import { SITE_URL } from "@/lib/site";
import { LASTFM_PROVIDER, LASTFM_START_PATH } from "../../../shared/lastfm";
import { lastfmAvailable } from "../../../shared/lastfmServer";
import { callbackPath, isLinkProvider, LINK_PROVIDERS, PROVIDER_OAUTH, type LinkProvider } from "../../../shared/linkedAccounts";
import { availableProviders } from "../../../shared/linkedAccountsServer";

/** Spotify / YouTube (playlists for /library) and Last.fm (scrobbling). */
export type ConnectionProvider = LinkProvider | typeof LASTFM_PROVIDER;

export function isConnectionProvider(value: unknown): value is ConnectionProvider {
  return value === LASTFM_PROVIDER || isLinkProvider(value);
}

/**
 * Connected accounts as the dashboard shows them: one row per provider,
 * never the tokens. Shared by GET /api/connect and the profile page. The
 * Last.fm row is only there once Last.fm is configured (LASTFM_API_KEY…).
 */
export interface ConnectionView {
  provider: ConnectionProvider;
  label: string;
  /** The provider's OAuth client (Last.fm: its API account) and the encryption key are configured. */
  available: boolean;
  connected: boolean;
  /** Where Connect goes (GET starts the flow) and Disconnect is sent (DELETE). */
  path: string;
  displayName?: string;
  avatarUrl?: string;
  /** ISO time the account was first connected. */
  connectedAt?: string;
  /** Last.fm: scrobbling is paused (/lastfm scrobbling). */
  paused?: boolean;
  /** Last.fm: Last.fm stopped accepting Bypass for this account; it has to be linked again. */
  broken?: boolean;
}

/** `connectError` codes the callback sends back to the profile page. */
export const CONNECT_ERRORS = ["denied", "not_allowlisted", "no_refresh_token", "state", "not_configured", "failed"] as const;
export type ConnectErrorCode = (typeof CONNECT_ERRORS)[number];

export function isConnectErrorCode(value: unknown): value is ConnectErrorCode {
  return typeof value === "string" && (CONNECT_ERRORS as readonly string[]).includes(value);
}

/** Rows for every provider, without touching the database (demo, or no session). */
export function emptyConnections(): ConnectionView[] {
  const available = new Set(availableProviders());
  const rows: ConnectionView[] = LINK_PROVIDERS.map((provider) => ({
    provider,
    label: PROVIDER_OAUTH[provider].label,
    available: available.has(provider),
    connected: false,
    path: `/api/connect/${provider}`,
  }));
  // Scrobbling is a feature only once it is set up: no "not configured" row for it.
  if (lastfmAvailable()) rows.push({ provider: LASTFM_PROVIDER, label: "Last.fm", available: true, connected: false, path: LASTFM_START_PATH });
  return rows;
}

interface StoredAccount {
  provider: string;
  displayName: string;
  avatarUrl?: string;
  createdAt?: Date;
  scrobbling?: boolean;
  brokenAt?: Date | null;
}

/** The user's connections, one row per provider. */
export async function listConnections(userId: string): Promise<ConnectionView[]> {
  await connectToDatabase();
  const rows = emptyConnections();
  const [accounts, lastfm] = await Promise.all([
    LinkedAccount.find({ userId, provider: { $in: [...LINK_PROVIDERS] } })
      .select("provider displayName avatarUrl createdAt")
      .lean<StoredAccount[]>(),
    rows.some((r) => r.provider === LASTFM_PROVIDER)
      ? LastfmAccount.findOne({ userId, provider: LASTFM_PROVIDER }).select("provider displayName createdAt scrobbling brokenAt").lean<StoredAccount>()
      : null,
  ]);
  const byProvider = new Map<string, StoredAccount>(accounts.map((d) => [d.provider, d]));
  if (lastfm) byProvider.set(LASTFM_PROVIDER, lastfm);
  return rows.map((row) => {
    const doc = byProvider.get(row.provider);
    if (!doc) return row;
    return {
      ...row,
      connected: true,
      displayName: doc.displayName,
      avatarUrl: doc.avatarUrl || undefined,
      connectedAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : undefined,
      ...(row.provider === LASTFM_PROVIDER ? { paused: doc.scrobbling === false, broken: Boolean(doc.brokenAt) } : {}),
    };
  });
}

/** The redirect URI registered with the provider (public site URL, never NEXTAUTH_URL). */
export function redirectUriFor(provider: LinkProvider): string {
  return `${SITE_URL}${callbackPath(provider)}`;
}

/** Profile page URL with the outcome of a connection attempt, landing on the Connections section. */
export function connectionsPageUrl(
  outcome: { connected: ConnectionProvider } | { error: ConnectErrorCode; provider: ConnectionProvider },
): string {
  const params = new URLSearchParams(
    "connected" in outcome ? { connected: outcome.connected } : { connectError: outcome.error, provider: outcome.provider },
  );
  return `${SITE_URL}/profile?${params.toString()}#connections`;
}

/** Sign-in page that returns to the profile page afterwards. */
export function loginUrl(): string {
  return `${SITE_URL}/login?${new URLSearchParams({ callbackUrl: "/profile" }).toString()}`;
}

/** Secret for the CSRF state HMAC: the same one Auth.js signs sessions with. */
export function connectStateSecret(): string {
  return process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || "";
}
