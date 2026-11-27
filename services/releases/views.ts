import { ButtonBuilder, ButtonStyle, ContainerBuilder, SeparatorSpacingSize } from "discord.js";
import { SITE_URL } from "../../shared/links";
import { LIMITS, parseArtistRef, type ArtistSummary, type ReleaseFilters, type ReleaseSummary } from "../../shared/releases";
import { isHttpUrl, linkLabel, safeText, truncate } from "../../utils/format";
import { i18n } from "../../utils/i18n";
import type { ReleaseSource } from "./api";
import { RELEASE_ACCENT } from "./card";
import type { FollowOutcome } from "./follows";
import type { FollowRecord, PrefsRecord, ReleaseRecord } from "./types";

export const LIST_PAGE_SIZE = 5;
const FEED_LINES = 15;
const FILTER_KEYS: (keyof ReleaseFilters)[] = ["albums", "singles", "compilations", "features"];
const DASHBOARD_URL = `${SITE_URL}/releases`;

function unixDate(iso: string | null): string | null {
  const time = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(time) ? `<t:${Math.floor(time / 1000)}:D>` : null;
}

function latestLine(latest: ReleaseSummary | null): string {
  if (!latest) return i18n.__("releases.noLatest");
  const name = isHttpUrl(latest.url) ? `[${linkLabel(latest.name, 60)}](${latest.url})` : safeText(latest.name, 60);
  return i18n.__mf("releases.latestRelease", { name: `**${name}**`, date: unixDate(latest.date) ?? "—" });
}

function blockedBanner(prefs: PrefsRecord): string | null {
  return prefs.dmBlockedAt ? i18n.__mf("releases.dmBlocked", { url: DASHBOARD_URL }) : null;
}

const artistUrl = (id: string) => `https://open.spotify.com/artist/${id}`;

/** One page of the user's follows (5 per page), with a Manage button each. */
export function buildFollowList(
  follows: (FollowRecord & { latest: ReleaseSummary | null })[],
  page: number,
  prefs: PrefsRecord,
  suggestions: ArtistSummary[] = []
): ContainerBuilder {
  const container = new ContainerBuilder().setAccentColor(RELEASE_ACCENT);
  container.addTextDisplayComponents((t) =>
    t.setContent(`### 🔔 ${i18n.__mf("releases.listTitle", { count: follows.length, limit: LIMITS.personalFollows })}`)
  );
  const banner = blockedBanner(prefs);
  if (banner) container.addTextDisplayComponents((t) => t.setContent(banner));
  container.addSeparatorComponents((s) => s.setDivider(true).setSpacing(SeparatorSpacingSize.Small));

  if (follows.length === 0) {
    container.addTextDisplayComponents((t) => t.setContent(i18n.__("releases.empty")));
    if (suggestions.length) {
      container.addTextDisplayComponents((t) => t.setContent(`-# ${i18n.__("releases.suggestTitle")}`));
      container.addActionRowComponents((row) =>
        row.setComponents(
          ...suggestions.slice(0, 5).map((a) =>
            new ButtonBuilder().setCustomId(`releases:follow:${a.id}`).setEmoji("🔔").setLabel(truncate(a.name, 80)).setStyle(ButtonStyle.Secondary)
          )
        )
      );
    }
  } else {
    const pages = Math.max(1, Math.ceil(follows.length / LIST_PAGE_SIZE));
    const current = Math.min(Math.max(0, page), pages - 1);
    for (const f of follows.slice(current * LIST_PAGE_SIZE, (current + 1) * LIST_PAGE_SIZE)) {
      const tags = f.muted ? ` · 🔕 ${i18n.__("releases.mutedTag")}` : "";
      const content = `**[${linkLabel(f.artistName, 60)}](${artistUrl(f.artistId)})**${tags}\n-# ${latestLine(f.latest)}`;
      container.addSectionComponents((section) =>
        section
          .addTextDisplayComponents((t) => t.setContent(content))
          .setButtonAccessory((b) => b.setCustomId(`releases:manage:${f.artistId}`).setLabel(i18n.__("releases.manage")).setStyle(ButtonStyle.Secondary))
      );
    }
    if (pages > 1) {
      container.addActionRowComponents((row) =>
        row.setComponents(
          new ButtonBuilder().setCustomId(`releases:page:${current - 1}`).setEmoji("◀️").setStyle(ButtonStyle.Secondary).setDisabled(current === 0),
          new ButtonBuilder().setCustomId(`releases:pageinfo`).setLabel(`${current + 1}/${pages}`).setStyle(ButtonStyle.Secondary).setDisabled(true),
          new ButtonBuilder().setCustomId(`releases:page:${current + 1}`).setEmoji("▶️").setStyle(ButtonStyle.Secondary).setDisabled(current >= pages - 1)
        )
      );
    }
  }

  container.addSeparatorComponents((s) => s.setDivider(true).setSpacing(SeparatorSpacingSize.Small));
  container.addActionRowComponents((row) =>
    row.setComponents(
      new ButtonBuilder()
        .setCustomId(`releases:dm:${prefs.dm ? "off" : "on"}`)
        .setEmoji(prefs.dm ? "🔔" : "🔕")
        .setLabel(i18n.__(prefs.dm ? "releases.dmButtonOn" : "releases.dmButtonOff"))
        .setStyle(prefs.dm ? ButtonStyle.Success : ButtonStyle.Secondary),
      new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(DASHBOARD_URL).setLabel(i18n.__("releases.openDashboard"))
    )
  );
  return container;
}

/** Filter toggles, mute and unfollow for one followed artist. */
export function buildArtistControls(follow: FollowRecord): ContainerBuilder {
  const container = new ContainerBuilder().setAccentColor(RELEASE_ACCENT);
  container.addTextDisplayComponents((t) =>
    t.setContent(`### ${i18n.__mf("releases.manageTitle", { artist: safeText(follow.artistName, 80) })}\n-# ${i18n.__("releases.manageHint")}`)
  );
  container.addActionRowComponents((row) =>
    row.setComponents(
      ...FILTER_KEYS.map((key) =>
        new ButtonBuilder()
          .setCustomId(`releases:filter:${follow.artistId}:${key}`)
          .setEmoji(follow.filters[key] ? "✅" : "⬜")
          .setLabel(i18n.__(`releases.filters.${key}`))
          .setStyle(follow.filters[key] ? ButtonStyle.Success : ButtonStyle.Secondary)
      )
    )
  );
  container.addActionRowComponents((row) =>
    row.setComponents(
      follow.muted
        ? new ButtonBuilder().setCustomId(`releases:unmute:${follow.artistId}`).setEmoji("🔔").setLabel(i18n.__("releases.unmuteButton")).setStyle(ButtonStyle.Success)
        : new ButtonBuilder().setCustomId(`releases:mute:${follow.artistId}`).setEmoji("🔕").setLabel(i18n.__("releases.muteButton")).setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`releases:unfollow:${follow.artistId}`).setLabel(i18n.__("releases.unfollowButton")).setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(artistUrl(follow.artistId)).setLabel(i18n.__("releases.card.spotify"))
    )
  );
  return container;
}

/** Reply to a successful follow: who, their latest release, how alerts will arrive, Undo. */
export function buildFollowedReply(outcome: Extract<FollowOutcome, { ok: true }>, prefs: PrefsRecord): ContainerBuilder {
  const { artist, latest, status } = outcome;
  const container = new ContainerBuilder().setAccentColor(RELEASE_ACCENT);
  const name = safeText(artist.name, 80);
  const lines = [
    status === "added" ? i18n.__mf("releases.followed", { artist: name }) : i18n.__mf("releases.alreadyFollowing", { artist: name }),
    latestLine(latest)
  ];
  const banner = blockedBanner(prefs);
  if (banner) lines.push(banner);
  else lines.push(prefs.dm ? i18n.__("releases.hintDm") : i18n.__("releases.hintDmOff"));
  if (!prefs.push) lines.push(`-# ${i18n.__mf("releases.hintPush", { url: DASHBOARD_URL })}`);
  const body = lines.join("\n");
  if (isHttpUrl(artist.image)) {
    container.addSectionComponents((section) =>
      section.addTextDisplayComponents((t) => t.setContent(body)).setThumbnailAccessory((thumb) => thumb.setURL(artist.image!).setDescription(name))
    );
  } else {
    container.addTextDisplayComponents((t) => t.setContent(body));
  }
  const row: ButtonBuilder[] = [];
  if (status === "added") row.push(new ButtonBuilder().setCustomId(`releases:undo:${artist.id}`).setLabel(i18n.__("releases.undo")).setStyle(ButtonStyle.Secondary));
  row.push(
    new ButtonBuilder().setCustomId(`releases:manage:${artist.id}`).setLabel(i18n.__("releases.manage")).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(artistUrl(artist.id)).setLabel(i18n.__("releases.card.spotify"))
  );
  container.addActionRowComponents((r) => r.setComponents(...row));
  return container;
}

/** Recent releases of followed artists. */
export function buildLatestFeed(releases: ReleaseRecord[]): ContainerBuilder {
  const container = new ContainerBuilder().setAccentColor(RELEASE_ACCENT);
  container.addTextDisplayComponents((t) => t.setContent(`### 🎵 ${i18n.__("releases.latestTitle")}`));
  container.addSeparatorComponents((s) => s.setDivider(true).setSpacing(SeparatorSpacingSize.Small));
  if (releases.length === 0) {
    container.addTextDisplayComponents((t) => t.setContent(i18n.__("releases.latestEmpty")));
    return container;
  }
  const lines = releases.slice(0, FEED_LINES).map((r) => {
    const title = isHttpUrl(r.url) ? `[${linkLabel(r.name, 60)}](${r.url})` : safeText(r.name, 60);
    const who = safeText(r.artists.map((a) => a.name).join(", "), 60);
    const when = unixDate(r.date);
    return `${title}${who ? ` — ${who}` : ""}${when ? ` · ${when}` : ""}`;
  });
  container.addTextDisplayComponents((t) => t.setContent(lines.join("\n")));
  return container;
}

/** Autocomplete choices for an artist option: Spotify search, links passed through. */
export async function artistAutocomplete(query: string, source: ReleaseSource): Promise<{ name: string; value: string }[]> {
  const text = query.trim();
  if (!text) return [];
  const linked = parseArtistRef(text);
  if (linked) return [{ name: truncate(`🔗 ${text}`, 100), value: linked }];
  try {
    const artists = await source.searchArtists(text, 10);
    return artists.slice(0, 25).map((a) => ({ name: truncate(`${a.name}${a.verified ? " ✔" : ""}`, 100), value: a.id }));
  } catch {
    return [];
  }
}
