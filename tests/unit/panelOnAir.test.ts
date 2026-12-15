import { EventEmitter } from "events";
import { QueueRepeatMode } from "discord-player";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DiscordPlayerService } from "../../services/discordPlayer";
import { PlayerPanelService } from "../../services/playerPanel";
import { setOnAir } from "../../services/stations/onAir";

const station = {
  title: "Smooth Jazz Lounge",
  author: "The United States Of America · jazz",
  url: "bypass-station:id=ef07dbb2-1176-4b09-bb87-9e841300c3cf",
  thumbnail: "",
  durationMS: 0,
  requestedBy: null,
  playlist: null,
  metadata: null
};

function stationQueue(id: string, track: object = { ...station }): any {
  return {
    guild: { id, name: "Server" },
    metadata: {},
    deleted: false,
    currentTrack: track,
    repeatMode: QueueRepeatMode.OFF,
    tracks: { size: 0, at: () => undefined },
    node: { isPaused: () => false, getTimestamp: () => null, volume: 80 }
  };
}

const events = new EventEmitter();
const queues = new Map<string, any>();
vi.spyOn(DiscordPlayerService.getInstance(), "getPlayer").mockReturnValue({ events, nodes: { cache: queues } } as any);
const panel = PlayerPanelService.getInstance();
const refresh = vi.spyOn(panel, "refresh").mockImplementation(() => undefined);
panel.attach();

/** The panel's text, as Discord would show it. */
function panelText(queue: unknown): string {
  return JSON.stringify((panel as any).buildContainer(queue, 0).toJSON());
}

describe("a station's song on the player panel", () => {
  beforeEach(() => {
    queues.clear();
    refresh.mockClear();
  });

  it("shows what the station has on air", () => {
    const queue = stationQueue("g1");
    setOnAir(queue.currentTrack, "Paul Hardcastle - Lucky Star");

    expect(panelText(queue)).toContain("On air: Paul Hardcastle - Lucky Star");
  });

  it("shows no on-air line before the station names a song", () => {
    expect(panelText(stationQueue("g2"))).not.toContain("On air");
  });

  it("refreshes the panel of the server playing that station when its song changes", () => {
    const playing = stationQueue("g3");
    const other = stationQueue("g4");
    queues.set("g3", playing).set("g4", other);

    setOnAir(playing.currentTrack, "Return of the Rainman");

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledWith(playing);
  });

  it("leaves panels alone for a station no longer playing", () => {
    const queue = stationQueue("g5");
    queues.set("g5", queue);
    const gone = { ...station };

    setOnAir(gone, "Someone - Something");

    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("an episode of unknown length on the player panel", () => {
  it("is not shown as live, and shows the time played without a bar", () => {
    const episode = { ...station, title: "Show 74", author: "Hardcore History", url: "bypass-podcast:show=1&episode=aaaaaaaaaaaa" };
    const queue = stationQueue("g6", episode);
    queue.node.getTimestamp = () => ({ current: { value: 65_000 } });

    const text = panelText(queue);

    expect(text).not.toContain("LIVE");
    expect(text).not.toContain("0:00");
    expect(text).toContain("1:05");
  });
});
