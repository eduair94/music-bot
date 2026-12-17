"use client";

import type { RoomView } from "@/lib/activity/types";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ActivitySession } from "./boot";
import { roundAudio } from "./client";

/**
 * The quiz's sound: each round's clip is downloaded before the round opens
 * (the next one during the reveal), starts when the round opens on the
 * server's clock (a late joiner starts mid-clip, in step with everyone), keeps
 * playing through the reveal and stops at the next countdown. Volume and mute
 * are remembered on this device.
 */

const VOLUME_KEY = "bypass-games-volume";

export interface RoundAudio {
  volume: number;
  muted: boolean;
  /** The browser refused to start the sound until the player taps something. */
  blocked: boolean;
  setVolume: (value: number) => void;
  toggleMute: () => void;
  /** Start the sound from a tap (unblocks autoplay). */
  resume: () => void;
}

function storedVolume(): number {
  if (typeof window === "undefined") return 0.8;
  const value = Number(window.localStorage.getItem(VOLUME_KEY));
  return Number.isFinite(value) && value >= 0 && value <= 1 && window.localStorage.getItem(VOLUME_KEY) !== null ? value : 0.8;
}

export function useRoundAudio(session: ActivitySession | null, view: RoomView | null, serverNow: () => number): RoundAudio {
  const audio = useRef<HTMLAudioElement | null>(null);
  const clips = useRef(new Map<string, Promise<string | null>>());
  const [volume, setVolumeState] = useState(storedVolume);
  const [muted, setMuted] = useState(false);
  const [blocked, setBlocked] = useState(false);

  const match = view?.phase === "playing" && view.match?.game === "quiz" ? view.match : null;
  const matchId = match?.id ?? null;
  const round = match?.round ?? -1;
  const stage = match?.stage ?? null;
  const total = match?.total ?? 0;
  const opensAt = match?.opensAt ?? 0;

  useEffect(() => {
    audio.current = new Audio();
    audio.current.preload = "auto";
    return () => {
      audio.current?.pause();
      audio.current = null;
    };
  }, []);

  useEffect(() => {
    if (audio.current) audio.current.volume = muted ? 0 : volume;
  }, [volume, muted]);

  // A new match: forget the previous one's clips.
  useEffect(() => {
    const cache = clips.current;
    return () => {
      for (const clip of cache.values()) void clip.then((url) => url && URL.revokeObjectURL(url));
      cache.clear();
    };
  }, [matchId]);

  const clip = useCallback(
    (r: number): Promise<string | null> => {
      if (!session || !matchId) return Promise.resolve(null);
      const key = `${matchId}:${r}`;
      let pending = clips.current.get(key);
      if (!pending) {
        pending = roundAudio(session.token, session.instanceId, matchId, r).catch(() => null);
        clips.current.set(key, pending);
      }
      return pending;
    },
    [session, matchId],
  );

  const play = useCallback(async () => {
    const element = audio.current;
    if (!element) return;
    try {
      await element.play();
      setBlocked(false);
    } catch (error) {
      if ((error as Error)?.name === "NotAllowedError") setBlocked(true);
    }
  }, []);

  useEffect(() => {
    const element = audio.current;
    if (!element || !matchId || round < 0) {
      element?.pause();
      return;
    }
    void clip(round);
    if (stage === "reveal" && round + 1 < total) void clip(round + 1);
    if (stage === "countdown") {
      element.pause();
      return;
    }
    if (stage !== "open") return;
    let cancelled = false;
    void clip(round).then((url) => {
      if (cancelled || !url) return;
      if (element.src !== url) element.src = url;
      element.currentTime = Math.max(0, (serverNow() - opensAt) / 1000);
      void play();
    });
    return () => {
      cancelled = true;
    };
  }, [matchId, round, stage, total, opensAt, clip, play, serverNow]);

  // Leaving the quiz (final screen, lobby): silence.
  useEffect(() => {
    if (!matchId) audio.current?.pause();
  }, [matchId]);

  const setVolume = useCallback((value: number) => {
    setVolumeState(value);
    setMuted(value === 0);
    window.localStorage.setItem(VOLUME_KEY, String(value));
  }, []);

  return {
    volume,
    muted,
    blocked,
    setVolume,
    toggleMute: () => setMuted((m) => !m),
    resume: () => void play(),
  };
}
