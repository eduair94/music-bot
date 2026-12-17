"use client";

import { ActivityApiError, signIn, type SignedIn } from "./client";

/**
 * How the Activity starts, inside Discord or (dev mode only) in a plain tab:
 * who the player is, their session, and which room (instance) they are in.
 */

export interface ActivitySession extends SignedIn {
  instanceId: string;
  /** Discord's client platform ("desktop" | "mobile"), or "dev". */
  platform: string;
}

/** Inside Discord's iframe: the SDK reads these launch parameters from the URL. */
export function launchedByDiscord(search: string): boolean {
  const params = new URLSearchParams(search);
  return params.has("frame_id") && params.has("instance_id");
}

/** Dev mode's pretend room and player, from ?room=<name>&player=<n> (defaults: room 1, player 1). */
export function devIdentity(search: string): { room: string; slot: number } {
  const params = new URLSearchParams(search);
  const room = (params.get("room") ?? "1").replace(/[^\w-]/g, "").slice(0, 32) || "1";
  const slot = Number(params.get("player"));
  return { room: `dev-room-${room}`, slot: Number.isInteger(slot) && slot >= 1 && slot <= 999 ? slot : 1 };
}

export type BootStep = "connecting" | "signingIn" | "joining";

/**
 * Discord flow: SDK handshake (`ready`), OAuth `authorize` (identify only),
 * our server exchanges the code, then the SDK `authenticate`s with the token.
 */
export async function bootInDiscord(clientId: string, onStep: (step: BootStep) => void): Promise<ActivitySession> {
  onStep("connecting");
  const { DiscordSDK } = await import("@discord/embedded-app-sdk");
  const sdk = new DiscordSDK(clientId);
  await sdk.ready();
  onStep("signingIn");
  let code: string;
  try {
    ({ code } = await sdk.commands.authorize({
      client_id: clientId,
      response_type: "code",
      state: "",
      prompt: "none",
      scope: ["identify"],
    }));
  } catch {
    throw new ActivityApiError("authorize", 0);
  }
  const session = await signIn({ code });
  if (session.accessToken) {
    // Lets later SDK commands act as the player; the games themselves don't need it.
    await sdk.commands.authenticate({ access_token: session.accessToken }).catch(() => undefined);
  }
  return { ...session, instanceId: sdk.instanceId, platform: String(sdk.platform) };
}

export async function bootInDev(search: string): Promise<ActivitySession> {
  const { room, slot } = devIdentity(search);
  const session = await signIn({ dev: { slot } });
  return { ...session, instanceId: room, platform: "dev" };
}
