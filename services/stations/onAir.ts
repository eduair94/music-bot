import { EventEmitter } from "events";

/**
 * The song a playing station says is on air (ICY StreamTitle), per track.
 * The station's stream writes it (services/stations/extractor.ts); the player
 * panel reads it and refreshes when it changes (services/playerPanel.ts).
 */
const titles = new WeakMap<object, string>();
const changes = new EventEmitter();
changes.setMaxListeners(50);

export function setOnAir(track: object, title: string): void {
  if (titles.get(track) === title) return;
  titles.set(track, title);
  changes.emit("change", track, title);
}

/** What the station playing `track` has on air, if it says. */
export function onAirOf(track: object | null | undefined): string | null {
  return (track && titles.get(track)) || null;
}

/** Called with the track each time its station's song changes. Returns the unsubscribe. */
export function onOnAirChange(listener: (track: object, title: string) => void): () => void {
  changes.on("change", listener);
  return () => changes.off("change", listener);
}
