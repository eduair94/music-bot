import { type GuildQueue, QueueRepeatMode, type TrackSkipReason } from "discord-player";

/**
 * End the song playing so that the next one in the queue starts, for "play
 * this now". A song on repeat would start over instead of making way: its
 * loop goes off. A paused one would end only when someone resumes it. The
 * events call it "replaced", so it never counts as a song someone skipped.
 */
export function cutOffSong(queue: GuildQueue): void {
  if (queue.repeatMode === QueueRepeatMode.TRACK) queue.setRepeatMode(QueueRepeatMode.OFF);
  if (queue.node.isPaused()) queue.node.resume();
  queue.node.skip({ reason: "replaced" as TrackSkipReason, description: "Another song was asked for in its place" });
}
