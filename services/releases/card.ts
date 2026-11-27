import { ButtonBuilder, ButtonStyle, ContainerBuilder, SeparatorSpacingSize } from "discord.js";
import { SITE_URL } from "../../shared/links";
import { isHttpUrl, linkLabel, safeText } from "../../utils/format";
import { i18n } from "../../utils/i18n";
import type { ReleaseRecord } from "./types";

export type CardSurface = "dm" | "channel" | "preview";

export const RELEASE_ACCENT = 0x1db954;
const DIGEST_LINES = 10;
/** Custom ids carry at most this many artist ids (22 chars each, 100-char limit). */
const MAX_IDS = 3;

function typeLabel(release: ReleaseRecord): string {
  if (release.kind === "prerelease") return i18n.__("releases.card.prerelease");
  if (release.kind === "feature") return i18n.__("releases.card.feature");
  const key = { ALBUM: "album", SINGLE: "single", EP: "ep", COMPILATION: "compilation" }[release.type] ?? "album";
  return i18n.__(`releases.card.${key}`);
}

function artistLine(release: ReleaseRecord, max = 120): string {
  return safeText(release.artists.map((a) => a.name).join(", "), max);
}

/** "Out <date>" for future releases, "Released <date>" otherwise; null when undated. */
export function releaseDateLine(release: ReleaseRecord, now: Date): string | null {
  const time = release.date ? Date.parse(release.date) : NaN;
  if (!Number.isFinite(time)) return null;
  const stamp = `<t:${Math.floor(time / 1000)}:D>`;
  return time > now.getTime() ? i18n.__mf("releases.card.outOn", { date: stamp }) : i18n.__mf("releases.card.released", { date: stamp });
}

/** Artist ids for follow/mute buttons. */
export function cardArtistIds(release: ReleaseRecord): string {
  return release.artistIds.slice(0, MAX_IDS).join(",");
}

function single(release: ReleaseRecord, surface: CardSurface, now: Date): ContainerBuilder {
  const container = new ContainerBuilder().setAccentColor(RELEASE_ACCENT);
  const meta = [releaseDateLine(release, now), release.trackCount ? i18n.__mf("releases.card.tracks", { count: release.trackCount }) : null];
  if (release.variants > 0) meta.push(i18n.__mf("releases.card.moreVersions", { count: release.variants }));
  const header = [
    `-# 🎵 ${typeLabel(release)}`,
    `### ${safeText(release.name, 200)}`,
    release.artists.length ? `**${artistLine(release)}**` : null,
    meta.filter(Boolean).join(" · ") || null
  ]
    .filter(Boolean)
    .join("\n");

  const cover = release.cover.large ?? release.cover.medium ?? release.cover.small;
  if (isHttpUrl(cover)) {
    container.addSectionComponents((section) =>
      section.addTextDisplayComponents((t) => t.setContent(header)).setThumbnailAccessory((thumb) => thumb.setURL(cover).setDescription(safeText(release.name, 200)))
    );
  } else {
    container.addTextDisplayComponents((t) => t.setContent(header));
  }

  const row: ButtonBuilder[] = [
    new ButtonBuilder().setCustomId(`releases:play:${release.id}`).setEmoji("🎧").setLabel(i18n.__("releases.card.play")).setStyle(ButtonStyle.Primary)
  ];
  if (isHttpUrl(release.url)) {
    row.push(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(release.url).setLabel(i18n.__("releases.card.spotify")));
  }
  if (!release.artistIds.length) {
    // Sample / preview card without a real artist: nothing to follow or mute.
  } else if (surface === "dm") {
    row.push(
      new ButtonBuilder().setCustomId(`releases:mute:${cardArtistIds(release)}`).setEmoji("🔕").setLabel(i18n.__("releases.card.mute")).setStyle(ButtonStyle.Secondary)
    );
  } else {
    row.push(
      new ButtonBuilder().setCustomId(`releases:follow:${cardArtistIds(release)}`).setEmoji("🔔").setLabel(i18n.__("releases.card.follow")).setStyle(ButtonStyle.Secondary)
    );
  }
  container.addActionRowComponents((r) => r.setComponents(...row));
  container.addTextDisplayComponents((t) => t.setContent(`-# ${i18n.__("releases.card.footer")}`));
  return container;
}

function digest(releases: ReleaseRecord[], surface: CardSurface, guildId?: string): ContainerBuilder {
  const container = new ContainerBuilder().setAccentColor(RELEASE_ACCENT);
  container.addTextDisplayComponents((t) => t.setContent(`### 🎵 ${i18n.__mf("releases.card.digestTitle", { count: releases.length })}`));
  container.addSeparatorComponents((s) => s.setDivider(true).setSpacing(SeparatorSpacingSize.Small));
  const lines = releases.slice(0, DIGEST_LINES).map((release) => {
    const title = isHttpUrl(release.url) ? `[${linkLabel(release.name, 60)}](${release.url})` : safeText(release.name, 60);
    const who = artistLine(release, 60);
    return `${title}${who ? ` — ${who}` : ""} · ${typeLabel(release)}`;
  });
  if (releases.length > DIGEST_LINES) lines.push(`-# ${i18n.__mf("releases.card.andMore", { count: releases.length - DIGEST_LINES })}`);
  container.addTextDisplayComponents((t) => t.setContent(lines.join("\n")));
  // A server channel links its own feed page; a DM links the reader's inbox.
  const link =
    surface !== "dm" && guildId
      ? new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(`${SITE_URL}/servers/${guildId}/releases`).setLabel(i18n.__("releases.card.openFeed"))
      : new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(`${SITE_URL}/releases`).setLabel(i18n.__("releases.card.openInbox"));
  container.addActionRowComponents((r) => r.setComponents(link));
  container.addTextDisplayComponents((t) => t.setContent(`-# ${i18n.__("releases.card.footer")}`));
  return container;
}

/** One release, or a digest of several (rendered in the current i18n locale). */
export function buildReleaseCard(releases: ReleaseRecord[], opts: { surface: CardSurface; now: Date; guildId?: string }): ContainerBuilder {
  return releases.length > 1 ? digest(releases, opts.surface, opts.guildId) : single(releases[0], opts.surface, opts.now);
}
