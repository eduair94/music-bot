"use client";

import type { RoomAction, RoomView } from "@/lib/activity/types";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ActivitySession } from "./boot";
import { act as sendAction, ActivityApiError, joinRoom, pollRoom } from "./client";

/**
 * The room as this player sees it, kept live by a long poll (each answer
 * comes back as soon as the room changes), plus the server's clock so every
 * player's timer ends together. A lost connection retries with backoff; a
 * room the server lost is joined again.
 */

/** Errors that end the session: the page shows them instead of the game. */
const FATAL = new Set(["signed_out", "not_in_instance", "unknown_instance", "module_off", "room_full", "not_in_room"]);
const BACKOFF_MS = [500, 1000, 2000, 4000, 8000];

export interface LiveRoom {
  view: RoomView | null;
  /** Session-ending error code (games.error.<code>). */
  fatal: string | null;
  /** The connection is retrying. */
  offline: boolean;
  /** Server time now, from the last measured offset. */
  serverNow: () => number;
  /** Send an action; resolves to an error code, or null when it went through. */
  act: (action: RoomAction) => Promise<string | null>;
}

export function useRoom(session: ActivitySession | null): LiveRoom {
  const [view, setView] = useState<RoomView | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const offset = useRef(0);
  const latest = useRef(0);

  const accept = useCallback((next: RoomView, sentAt?: number) => {
    const receivedAt = Date.now();
    // A request-response pair gives the best clock estimate: the server built the view mid-way.
    offset.current = sentAt !== undefined ? next.now - (sentAt + receivedAt) / 2 : next.now - receivedAt;
    if (next.v < latest.current) return;
    latest.current = next.v;
    setView(next);
  }, []);

  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    let failures = 0;
    let joined = false;

    const run = async () => {
      while (!controller.signal.aborted) {
        try {
          if (!joined) {
            const sentAt = Date.now();
            accept(await joinRoom(session.token, session.instanceId), sentAt);
            joined = true;
          } else {
            accept(await pollRoom(session.token, session.instanceId, latest.current, controller.signal));
          }
          failures = 0;
          setOffline(false);
        } catch (error) {
          if (controller.signal.aborted) return;
          const code = error instanceof ActivityApiError ? error.code : "network";
          if (FATAL.has(code)) {
            setFatal(code);
            return;
          }
          if (code === "no_room") {
            joined = false;
            latest.current = 0;
          }
          setOffline(true);
          await new Promise((resolve) => setTimeout(resolve, BACKOFF_MS[Math.min(failures, BACKOFF_MS.length - 1)]));
          failures++;
        }
      }
    };
    void run();
    return () => controller.abort();
  }, [session, accept]);

  const act = useCallback(
    async (action: RoomAction) => {
      if (!session) return "signed_out";
      try {
        const sentAt = Date.now();
        accept(await sendAction(session.token, session.instanceId, action), sentAt);
        return null;
      } catch (error) {
        return error instanceof ActivityApiError ? error.code : "network";
      }
    },
    [session, accept],
  );

  const serverNow = useCallback(() => Date.now() + offset.current, []);

  return { view, fatal, offline, serverNow, act };
}
