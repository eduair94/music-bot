import type { GuildQueue } from "discord-player";
import { ActionRowBuilder, StringSelectMenuBuilder } from "discord.js";
import { mention } from "../structs/commandRegistry";
import { i18n } from "../utils/i18n";
import { RADIO_STATIONS, STATION_IDS } from "./radioLogic";

/**
 * The genre stations of /radio as a menu: picking one starts the music, no
 * song name to think of. Shown where the bot is new or sits in a channel in
 * silence. The menu works for as long as the message is there (the "radio"
 * component handler of commands/radio.ts), and `place` says in the
 * telemetry which message the music came from (`/radio menu:<place>`).
 */
export type StationMenuPlace = "welcome" | "nudge" | "return" | "join" | "247" | "radio";

export function stationMenuRow(place: StationMenuPlace): ActionRowBuilder<StringSelectMenuBuilder> {
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`radio:station:${place}`)
      .setPlaceholder(i18n.__("radio.menuPlaceholder"))
      .addOptions(
        STATION_IDS.map((id) => ({ label: i18n.__(`radio.station.${id}`), value: id, emoji: { name: RADIO_STATIONS[id].emoji } }))
      )
  );
}

/**
 * The reply of a command that brought the bot into a voice channel (/join,
 * /247), or that needed a song playing (/radio on its own). With nothing to play there, it says how the music starts and
 * offers the stations; else it is `line` alone.
 */
export function joinedReply(line: string, queue: GuildQueue | null | undefined, place: StationMenuPlace) {
  const silent = !queue || queue.deleted || (!queue.currentTrack && queue.tracks.size === 0);
  if (!silent) return { content: line };
  return { content: `${line}\n${i18n.__mf("radio.menuHint", { play: mention("play") })}`, components: [stationMenuRow(place)] };
}
