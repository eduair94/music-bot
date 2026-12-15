import type { GuildQueue, Track } from "discord-player";
import { isStationTrack } from "../sourceQueries";

const WRAPPED = Symbol("replayStationsLive");

type PlayFn = GuildQueue["node"]["play"];

/**
 * A live station has nothing to seek to. discord-player replays the current
 * track at its played time for a seek, /rewind or an effect change, and
 * FFmpeg then throws away that much of the fresh live audio: a station that
 * played for ten minutes would go silent for ten minutes. Station replays
 * start at the live edge instead. Every other track keeps its seek.
 */
export function replayStationsLive(queue: GuildQueue): void {
  const node = queue.node as GuildQueue["node"] & { [WRAPPED]?: true };
  if (node[WRAPPED]) return;
  const play: PlayFn = node.play.bind(node);
  node.play = ((res?: Track | number, options?: Parameters<PlayFn>[1]) => {
    const track = res === undefined ? queue.currentTrack : typeof res === "number" ? null : res;
    const live = Boolean(options?.seek) && isStationTrack(track);
    return play(res, live ? { ...options, seek: 0 } : options);
  }) as PlayFn;
  node[WRAPPED] = true;
}
