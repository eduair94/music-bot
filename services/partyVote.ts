import { randomBytes } from "crypto";
import { GuildQueue, QueryType, Track } from "discord-player";
import {
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  ContainerBuilder,
  GuildMember,
  Message,
  MessageFlags,
  RepliableInteraction,
  SeparatorSpacingSize
} from "discord.js";
import { mention } from "../structs/commandRegistry";
import { isButton, registerComponentHandler } from "../structs/componentRouter";
import { formatDuration, isHttpUrl, linkLabel, safeText, truncate } from "../utils/format";
import { localeForGuild } from "../utils/guildLocale";
import { BotLocale, i18n, runWithLocale } from "../utils/i18n";
import { canUse, denialMessage, voteDenial } from "../utils/permissions";
import { playErrorMessage } from "../utils/playFlow";
import { serverRuleMessage } from "../utils/serverRules";
import { ensureAutoplayNext, findRelatedTracks } from "./autoplay";
import { DiscordPlayerService, hasSongOn, isGuessGameQueue, isResumedStart, PlayError } from "./discordPlayer";
import { scheduleDelete } from "./expiringPosts";
import { withTimeout } from "./growth/logic";
import { GuildSettingsService } from "./guildSettings";
import { PlayerPanelService } from "./playerPanel";
import {
  castVote,
  clampLiveSeconds,
  FILLED_CANDIDATES,
  MAX_CANDIDATES,
  MAX_EXTENSION_MS,
  MIN_CANDIDATES,
  partyShouldOpen,
  pickWinner,
  recheckMs,
  roundLengthMs,
  tally
} from "./partyVoteLogic";

/**
 * Listen together: the people in the bot's voice channel vote which song
 * plays next. A round puts up to four songs on a ballot (the next ones in
 * the queue, topped up with songs related to the one playing, plus what
 * members nominate with /party vote song:), one button each. Only listeners
 * vote, one vote each, and may change it. The round closes 20 s before the
 * song ends (live streams: after the server's live time) and the winner is
 * moved, or added, to play next; ties go to queue order.
 *
 * Party mode (a server setting, /party mode) opens a round for every song
 * while two or more people listen. Each bot instance runs the rounds of its
 * own queues: in a fleet, the instance playing in a channel owns its rounds.
 *
 * Rounds live in memory. A restart closes them (shutdown edits the cards);
 * a crash leaves the card, whose buttons then answer "this vote is over"
 * and which the expiring-posts sweep deletes later.
 */

const ACCENT = 0xf8aa2a;
const WON_ACCENT = 0x57f287;
const V2 = MessageFlags.IsComponentsV2;
const EPHEMERAL = MessageFlags.Ephemeral;
const NO_MENTIONS = { parse: [] as never[] };
const NUMBER_EMOJI = ["1️⃣", "2️⃣", "3️⃣", "4️⃣"];
const SOURCE_EMOJI: Record<CandidateSource, string> = { queue: "📜", related: "✨", nominated: "✋" };
/** A closed round's card stays this long, then goes. */
export const RESULT_TTL_MS = 3 * 60_000;
/** Related songs are a yt-dlp listing away; a ballot never waits longer for them. */
const RELATED_TIMEOUT_MS = 12_000;
const SETTINGS_TIMEOUT_MS = 1_500;
const BAR_WIDTH = 8;

export type RoundSource = "command" | "panel" | "party" | "fleet";
type CandidateSource = "queue" | "related" | "nominated";
type CancelReason = "stopped" | "partyOff" | "restart";

interface Candidate {
  track: Track;
  source: CandidateSource;
  nominatedBy?: string;
}

interface Round {
  id: string;
  guildId: string;
  queue: GuildQueue;
  /** The song the round is about: the winner plays when it ends. */
  songId: string;
  candidates: Candidate[];
  /** userId → candidate index. */
  votes: Map<string, number>;
  /** Who opened it; null for party mode. */
  openedBy: string | null;
  source: RoundSource;
  locale: BotLocale;
  closesAt: number;
  /** A paused song keeps the vote open, but never past this. */
  hardDeadline: number;
  message: Message | null;
  timer: NodeJS.Timeout | null;
  over: boolean;
}

const rounds = new Map<string, Round>(); // by guild
const byId = new Map<string, Round>(); // by round id (button custom ids)
/** Guilds whose round is being put together (lookups out): one round at a time. */
const opening = new Set<string>();

export function openRound(guildId: string): Round | null {
  return rounds.get(guildId) ?? null;
}

// ---------------------------------------------------------------- render

function humans(queue: GuildQueue): GuildMember[] {
  const channel = queue.channel;
  return channel ? [...channel.members.values()].filter((m) => !m.user.bot) : [];
}

function isListening(queue: GuildQueue): (userId: string) => boolean {
  const ids = new Set(humans(queue).map((m) => m.id));
  return (userId) => ids.has(userId);
}

/** `▰▰▰▱▱▱▱▱`: the candidate's share of the votes. */
export function voteBar(count: number, total: number, width = BAR_WIDTH): string {
  const filled = total > 0 ? Math.round((count / total) * width) : 0;
  return "▰".repeat(filled) + "▱".repeat(width - filled);
}

function songTitle(track: Track, max = 70): string {
  return isHttpUrl(track.url) ? `[${linkLabel(track.title, max)}](${track.url})` : safeText(track.title, max);
}

function sourceLabel(candidate: Candidate): string {
  if (candidate.source === "nominated") return i18n.__mf("party.source.nominated", { user: `<@${candidate.nominatedBy}>` });
  return i18n.__(`party.source.${candidate.source}`);
}

function candidateLines(round: Round, counts: number[], winner: number | null = null): string[] {
  const total = counts.reduce((a, b) => a + b, 0);
  return round.candidates.flatMap((candidate, i) => {
    const track = candidate.track;
    const length = track.durationMS ? `\`${formatDuration(track.durationMS)}\`` : `🔴 ${i18n.__("player.live")}`;
    const head = `${NUMBER_EMOJI[i] ?? "🎵"} ${winner === i ? "🏆 " : ""}**${songTitle(track)}** · ${safeText(track.author, 40)} · ${length}`;
    return [head, `-# ${voteBar(counts[i] ?? 0, total)} **${counts[i] ?? 0}** · ${SOURCE_EMOJI[candidate.source]} ${sourceLabel(candidate)}`];
  });
}

function ballotButtons(round: Round): ButtonBuilder[] {
  return round.candidates.map((candidate, i) =>
    new ButtonBuilder()
      .setCustomId(`party:${round.id}:${i}`)
      .setEmoji(NUMBER_EMOJI[i] ?? "🎵")
      .setLabel(truncate(displayName(candidate.track), 80))
      .setStyle(ButtonStyle.Secondary)
  );
}

function displayName(track: Track): string {
  return track.author ? `${track.title} — ${track.author}` : track.title;
}

/** The open ballot, in the server's language. */
export function renderOpen(round: Round): ContainerBuilder {
  return runWithLocale(round.locale, () => {
    const present = isListening(round.queue);
    const counts = tally(round.votes, round.candidates.length, present);
    const voted = counts.reduce((a, b) => a + b, 0);
    const channelId = round.queue.channel?.id;
    const by = round.openedBy ? i18n.__mf("party.openedBy", { user: `<@${round.openedBy}>` }) : `🎉 ${i18n.__("party.partyMode")}`;
    const room = round.candidates.length < MAX_CANDIDATES ? ` ${i18n.__mf("party.nominateHint", { command: mention("party", "vote") })}` : "";
    return new ContainerBuilder()
      .setAccentColor(ACCENT)
      .addTextDisplayComponents((t) => t.setContent([`### 🗳️ ${i18n.__("party.title")}`, `-# ${by}`].join("\n")))
      .addTextDisplayComponents((t) => t.setContent(candidateLines(round, counts).join("\n")))
      .addTextDisplayComponents((t) =>
        t.setContent(
          [
            `-# ${i18n.__mf("party.status", { votes: voted, listeners: humans(round.queue).length, time: `<t:${Math.ceil(round.closesAt / 1000)}:R>` })}`,
            `-# ${i18n.__mf("party.rules", { channel: channelId ? `<#${channelId}>` : "🔊" })}${room}`
          ].join("\n")
        )
      )
      .addActionRowComponents((row) => row.setComponents(ballotButtons(round)));
  });
}

type Outcome = { kind: "next" | "now"; winner: number } | { kind: "none" };

/** The closed ballot: who won and the final count. */
export function renderResult(round: Round, outcome: Outcome, counts: number[]): ContainerBuilder {
  return runWithLocale(round.locale, () => {
    const winner = outcome.kind === "none" ? null : outcome.winner;
    const headline =
      outcome.kind === "none"
        ? `💤 ${i18n.__("party.noVotes")}`
        : `🏆 ${i18n.__mf(outcome.kind === "now" ? "party.winnerNow" : "party.winnerNext", { title: `**${songTitle(round.candidates[outcome.winner].track)}**` })}`;
    const voted = counts.reduce((a, b) => a + b, 0);
    return new ContainerBuilder()
      .setAccentColor(winner === null ? ACCENT : WON_ACCENT)
      .addTextDisplayComponents((t) => t.setContent([`### 🗳️ ${i18n.__("party.resultTitle")}`, headline].join("\n")))
      .addSeparatorComponents((s) => s.setDivider(true).setSpacing(SeparatorSpacingSize.Small))
      .addTextDisplayComponents((t) =>
        t.setContent(
          [...candidateLines(round, counts, winner), `-# ${i18n.__mf("party.statusClosed", { votes: voted, listeners: humans(round.queue).length })}`].join("\n")
        )
      );
  });
}

function renderCancelled(round: Round, reason: CancelReason): ContainerBuilder {
  return runWithLocale(round.locale, () =>
    new ContainerBuilder()
      .setAccentColor(ACCENT)
      .addTextDisplayComponents((t) => t.setContent([`### 🗳️ ${i18n.__("party.title")}`, i18n.__(`party.cancelled.${reason}`)].join("\n")))
  );
}

/** Edit the round's card; a deleted card or a lost permission only means nobody sees it. */
async function editCard(round: Round, container: ContainerBuilder): Promise<Message | null> {
  if (!round.message) return null;
  return round.message.edit({ components: [container], flags: V2, allowedMentions: NO_MENTIONS }).catch((error) => {
    console.warn(`[PartyVote] Could not edit the card in ${round.guildId}:`, (error as Error)?.message ?? error);
    return null;
  });
}

// ------------------------------------------------------------ candidates

function sameSong(a: Track, b: Track): boolean {
  return a.id === b.id || (Boolean(a.url) && a.url === b.url);
}

/**
 * The ballot: the next songs in the queue, then songs related to the one
 * playing when the queue is short, then the nominee (if any). Never throws.
 */
export async function gatherCandidates(queue: GuildQueue, nominee: Candidate | null): Promise<Candidate[]> {
  const queued: Candidate[] = queue.tracks
    .toArray()
    .slice(0, FILLED_CANDIDATES)
    .map((track) => ({ track, source: "queue" as const }));
  const missing = FILLED_CANDIDATES - queued.length;
  let related: Candidate[] = [];
  const seed = queue.currentTrack;
  if (missing > 0 && seed) {
    // One spare in case the nominee is among them.
    const found = await withTimeout(findRelatedTracks(queue, seed, missing + 1), RELATED_TIMEOUT_MS, [] as Track[]);
    related = found
      .filter((track) => !nominee || !sameSong(track, nominee.track))
      .slice(0, missing)
      .map((track) => ({ track, source: "related" as const }));
  }
  const ballot = [...queued, ...related];
  if (nominee && !ballot.some((c) => sameSong(c.track, nominee.track))) ballot.push(nominee);
  return ballot.slice(0, MAX_CANDIDATES);
}

/**
 * A member's nomination: the first result for `query`, by the server's song
 * length limit and the "play" rule (a winning nominee is a song added).
 * Resolves with the candidate, or the refusal to tell them.
 */
async function resolveNominee(queue: GuildQueue, member: GuildMember, query: string): Promise<Candidate | string> {
  const verdict = await canUse(member, "play");
  if (!verdict.ok) return denialMessage(verdict);
  const isUrl = /^https?:\/\//i.test(query);
  const result = await DiscordPlayerService.getInstance()
    .search(query, { requestedBy: member.user, searchEngine: isUrl ? QueryType.AUTO : QueryType.YOUTUBE_SEARCH })
    .catch(() => null);
  const track = result?.tracks[0];
  if (!track) return playErrorMessage(new PlayError("noResults"), query);
  const settings = await withTimeout(GuildSettingsService.getInstance().getSettings(queue.guild.id), SETTINGS_TIMEOUT_MS, null);
  const maxMs = (settings?.maxSongDuration ?? 0) * 1000;
  if (maxMs > 0 && track.durationMS > maxMs) return playErrorMessage(new PlayError("tooLong", { max: maxMs }), query);
  return { track, source: "nominated", nominatedBy: member.id };
}

// ------------------------------------------------------------- lifecycle

function positionMs(queue: GuildQueue): number {
  return queue.node.getTimestamp()?.current.value ?? 0;
}

/** The server's live-stream vote time (unset: the default). */
async function liveSecondsFor(guildId: string): Promise<number> {
  const settings = await withTimeout(GuildSettingsService.getInstance().getSettings(guildId), SETTINGS_TIMEOUT_MS, null);
  return clampLiveSeconds(settings?.partyLiveSeconds);
}

/** How long a round opened now on the queue's song would stay open; null when too late. */
async function lengthNow(queue: GuildQueue): Promise<number | null> {
  const track = queue.currentTrack;
  if (!track) return null;
  return roundLengthMs({ durationMs: track.durationMS, positionMs: positionMs(queue), liveSeconds: await liveSecondsFor(queue.guild.id) });
}

function arm(round: Round, ms: number): void {
  if (round.timer) clearTimeout(round.timer);
  round.timer = setTimeout(() => void onTimer(round).catch((error) => console.error("[PartyVote] Close failed:", error)), Math.max(500, ms));
  round.timer.unref?.();
}

function forget(round: Round): void {
  round.over = true;
  if (round.timer) clearTimeout(round.timer);
  round.timer = null;
  if (rounds.get(round.guildId) === round) rounds.delete(round.guildId);
  byId.delete(round.id);
}

type Poster = (card: { components: ContainerBuilder[]; flags: number; allowedMentions: typeof NO_MENTIONS }) => Promise<Message | null>;

/**
 * Put the ballot up and start the clock. `post` sends the card (an answer
 * to the command or button, or a message in the queue's channel) and
 * resolves with it; without a card there is no round.
 */
async function startRound(
  queue: GuildQueue,
  candidates: Candidate[],
  opts: { openedBy: string | null; source: RoundSource; lengthMs: number; firstVote?: { userId: string; candidate: number } },
  post: Poster
): Promise<Round | null> {
  const track = queue.currentTrack;
  if (!track || queue.deleted) return null;
  const now = Date.now();
  const round: Round = {
    id: randomBytes(4).toString("hex"),
    guildId: queue.guild.id,
    queue,
    songId: track.id,
    candidates,
    votes: new Map(),
    openedBy: opts.openedBy,
    source: opts.source,
    locale: await localeForGuild(queue.guild),
    closesAt: now + opts.lengthMs,
    hardDeadline: now + opts.lengthMs + MAX_EXTENSION_MS,
    message: null,
    timer: null,
    over: false
  };
  if (opts.firstVote) round.votes.set(opts.firstVote.userId, opts.firstVote.candidate);

  round.message = await post({ components: [renderOpen(round)], flags: V2, allowedMentions: NO_MENTIONS }).catch((error) => {
    console.warn(`[PartyVote] Could not post the ballot in ${round.guildId}:`, (error as Error)?.message ?? error);
    return null;
  });
  if (!round.message) return null;
  // Something else took the server meanwhile (another round, the song ended): this card is void.
  if (rounds.has(round.guildId) || queue.deleted || queue.currentTrack?.id !== track.id) {
    round.over = true;
    await editCard(round, renderCancelled(round, "stopped"));
    void scheduleDelete(round.message, RESULT_TTL_MS);
    return null;
  }
  rounds.set(round.guildId, round);
  byId.set(round.id, round);
  arm(round, opts.lengthMs);
  // Should the bot die before the round closes, the card still goes (services/expiringPosts).
  void scheduleDelete(round.message, round.hardDeadline - now + RESULT_TTL_MS);
  console.log(`[PartyVote] Round ${round.id} in ${round.guildId} (${opts.source}): ${candidates.length} songs, closes in ${Math.round(opts.lengthMs / 1000)} s`);
  return round;
}

/** The close timer: close, or wait on (the song was paused or sought back). */
async function onTimer(round: Round): Promise<void> {
  if (round.over) return;
  const queue = round.queue;
  const track = queue.currentTrack;
  if (!track || track.id !== round.songId) return finish(round, "songChanged");
  const wait = recheckMs({
    durationMs: track.durationMS,
    positionMs: positionMs(queue),
    paused: queue.node.isPaused(),
    now: Date.now(),
    hardDeadline: round.hardDeadline
  });
  if (wait === null) return finish(round, "closed");
  arm(round, wait);
  if (!queue.node.isPaused()) {
    // Sought back: the close moved, and the card says when.
    round.closesAt = Date.now() + wait;
    await editCard(round, renderOpen(round));
  }
}

/**
 * Close the round and play the winner next. `songChanged`: the song ended
 * early (skip, seek) and the next one already plays, which may be the
 * winner itself. `queueEnded`: nothing was left, so a winner from outside
 * the queue starts now.
 */
async function finish(round: Round, how: "closed" | "songChanged" | "queueEnded"): Promise<void> {
  if (round.over) return;
  forget(round);
  const queue = round.queue;
  if (queue.deleted) return cancelCard(round, "stopped");

  const queued = queue.tracks.toArray();
  const current = queue.currentTrack;
  const available = round.candidates.map((c) => c.source !== "queue" || queued.some((t) => t.id === c.track.id) || current?.id === c.track.id);
  const counts = tally(round.votes, round.candidates.length, isListening(queue));
  const winner = pickWinner(counts, available);

  let outcome: Outcome = { kind: "none" };
  if (winner !== null) {
    const track = round.candidates[winner].track;
    if (current?.id === track.id) {
      outcome = { kind: "now", winner };
    } else {
      const at = queued.findIndex((t) => t.id === track.id);
      if (at > 0) queue.moveTrack(at, 0);
      else if (at < 0) {
        // A related song has no requester to name: the panel says the room picked it.
        if (round.candidates[winner].source === "related") track.setMetadata({ partyVote: true });
        queue.insertTrack(track, 0);
      }
      outcome = { kind: "next", winner };
      if (how === "queueEnded" && !hasSongOn(queue)) {
        await queue.node.play().catch((error) => console.warn("[PartyVote] Could not start the winner:", (error as Error)?.message ?? error));
      }
    }
    PlayerPanelService.getInstance().refresh(queue);
  }
  console.log(`[PartyVote] Round ${round.id} in ${round.guildId} closed (${how}): ${outcome.kind}${winner !== null ? ` #${winner + 1}` : ""}, votes ${counts.join("/")}`);
  const edited = await editCard(round, renderResult(round, outcome, counts));
  if (edited) void scheduleDelete(edited, RESULT_TTL_MS);
}

async function cancelCard(round: Round, reason: CancelReason): Promise<void> {
  const edited = await editCard(round, renderCancelled(round, reason));
  if (edited) void scheduleDelete(edited, RESULT_TTL_MS);
}

async function cancel(round: Round, reason: CancelReason): Promise<void> {
  if (round.over) return;
  forget(round);
  console.log(`[PartyVote] Round ${round.id} in ${round.guildId} cancelled (${reason})`);
  await cancelCard(round, reason);
}

/** Party mode was turned off: its open round goes too (rounds someone opened by hand stay). */
export async function endPartyRound(guildId: string): Promise<void> {
  const round = rounds.get(guildId);
  if (round?.source === "party") await cancel(round, "partyOff");
}

/** Shutdown: every open card says the vote closed, before the connection goes. */
export async function closeAllRounds(): Promise<void> {
  await Promise.allSettled([...rounds.values()].map((round) => cancel(round, "restart")));
}

// --------------------------------------------------------------- requests

/** How a request reaches the ballot: acknowledged before the slow part, then the card is posted. */
export interface VoteTransport {
  /** `card`: a public ballot will follow (otherwise only a private answer). */
  acknowledge(card: boolean): Promise<unknown>;
  /** Post the ballot; resolves with its message. */
  post: Poster;
}

/** What came of a request: a round opened, or a line for the member (`ok` for a nomination taken). */
export type VoteAnswer = { round: Round } | { ok: boolean; message: string };

const refuse = (message: string): VoteAnswer => ({ ok: false, message });

/** Why `member` may not open a round on (or vote in) the queue's session; null when they may. */
export async function voterRefusal(queue: GuildQueue, member: GuildMember): Promise<string | null> {
  const channelId = queue.channel?.id;
  if (!channelId || member.voice.channelId !== channelId) {
    return `🔇 ${i18n.__mf("party.joinToVote", { channel: channelId ? `<#${channelId}>` : "🔊" })}`;
  }
  // The winner moves in the queue: members denied "Edit the queue" by name or role stay out.
  return voteDenial(member, "queue");
}

/**
 * /party vote [song], the 🗳️ panel button, and the same forwarded to the
 * fleet instance playing in the member's channel. With no round open, opens
 * one (the song, if any, goes on the ballot with the member's vote); with one
 * open, the song is nominated onto it.
 */
export async function requestVote(
  queue: GuildQueue | null,
  member: GuildMember,
  query: string | null,
  transport: VoteTransport,
  source: Exclude<RoundSource, "party">
): Promise<VoteAnswer> {
  if (!queue || queue.deleted || !queue.currentTrack) return refuse(`❌ ${i18n.__("player.nothingPlaying")}`);
  if (isGuessGameQueue(queue)) return refuse(`🎮 ${i18n.__("player.guessRunning")}`);
  const refusal = await voterRefusal(queue, member);
  if (refusal) return refuse(refusal);

  const guildId = queue.guild.id;
  const open = rounds.get(guildId);
  if (open) {
    if (!query) return refuse(`🗳️ ${i18n.__mf("party.alreadyOpen", { link: open.message?.url ?? "" })}`);
    return nominate(open, member, query, transport);
  }
  if (opening.has(guildId)) return refuse(`🗳️ ${i18n.__("party.opening")}`);
  const lengthMs = await lengthNow(queue);
  if (lengthMs === null) return refuse(`⏱️ ${i18n.__("party.tooLate")}`);

  opening.add(guildId);
  try {
    await transport.acknowledge(true);
    let nominee: Candidate | null = null;
    if (query) {
      const found = await resolveNominee(queue, member, query);
      if (typeof found === "string") return refuse(found);
      nominee = found;
    }
    const songId = queue.currentTrack.id;
    const candidates = await gatherCandidates(queue, nominee);
    if (queue.deleted || queue.currentTrack?.id !== songId) return refuse(`❌ ${i18n.__("player.nothingPlaying")}`);
    if (candidates.length < MIN_CANDIDATES) return refuse(`🗳️ ${i18n.__mf("party.notEnough", { command: mention("party", "vote") })}`);
    const nomineeAt = nominee ? candidates.indexOf(nominee) : -1;
    const round = await startRound(
      queue,
      candidates,
      { openedBy: member.id, source, lengthMs, firstVote: nomineeAt >= 0 ? { userId: member.id, candidate: nomineeAt } : undefined },
      transport.post
    );
    return round ? { round } : refuse(`⚠️ ${i18n.__("party.postFailed")}`);
  } finally {
    opening.delete(guildId);
  }
}

/** A song for the open ballot, with the nominator's vote. */
async function nominate(round: Round, member: GuildMember, query: string, transport: VoteTransport): Promise<VoteAnswer> {
  const full = () => refuse(`🗳️ ${i18n.__mf("party.ballotFull", { max: MAX_CANDIDATES })}`);
  if (round.candidates.length >= MAX_CANDIDATES) return full();
  await transport.acknowledge(false);
  const found = await resolveNominee(round.queue, member, query);
  if (typeof found === "string") return refuse(found);
  // The search took a moment: the round may be over, or full, by now.
  if (round.over) return refuse(`⌛ ${i18n.__("party.over")}`);
  const title = `**${safeText(found.track.title, 80)}**`;
  if (round.candidates.some((c) => sameSong(c.track, found.track))) return refuse(`🗳️ ${i18n.__mf("party.onBallot", { title })}`);
  if (round.candidates.length >= MAX_CANDIDATES) return full();
  round.candidates.push(found);
  round.votes.set(member.id, round.candidates.length - 1);
  await editCard(round, renderOpen(round));
  return { ok: true, message: `✋ ${i18n.__mf("party.nominated", { title })}` };
}

/**
 * A slash command or a button: the ballot is the public answer, anything
 * else private. A public "thinking…" cannot turn private, so a refusal
 * after one replaces it with a private note.
 */
export async function voteFromInteraction(
  interaction: RepliableInteraction<"cached">,
  queue: GuildQueue | null,
  query: string | null,
  source: "command" | "panel"
): Promise<unknown> {
  let publicReply = false;
  const transport: VoteTransport = {
    async acknowledge(card) {
      publicReply = card;
      if (!interaction.deferred && !interaction.replied) await interaction.deferReply(card ? {} : { flags: EPHEMERAL });
    },
    post: async (card) => (await interaction.editReply(card as any)) as Message
  };
  const answer = await requestVote(queue, interaction.member, query, transport, source);
  if ("round" in answer) return answer.round;
  const body = { content: answer.message, allowedMentions: NO_MENTIONS };
  if (!interaction.deferred && !interaction.replied) return interaction.reply({ ...body, flags: EPHEMERAL });
  if (!publicReply) return interaction.editReply(body);
  await interaction.deleteReply().catch(() => undefined);
  return interaction.followUp({ ...body, flags: EPHEMERAL });
}

/**
 * /party vote typed in the primary for a channel this instance plays in
 * (fleet bus "partyvote"): the ballot goes to the session's text channel.
 */
export async function voteFromBus(queue: GuildQueue, member: GuildMember, query: string | null): Promise<{ ok: boolean; message: string }> {
  const channel = await PlayerPanelService.getInstance().channelFor(queue);
  const transport: VoteTransport = {
    acknowledge: async () => undefined,
    post: async (card) => (channel && "send" in channel ? ((await channel.send(card as any)) as Message) : null)
  };
  const answer = await requestVote(queue, member, query, transport, "fleet");
  if (!("round" in answer)) return answer;
  return { ok: true, message: i18n.__mf("party.openedIn", { channel: `<#${answer.round.message?.channelId ?? ""}>` }) };
}

// ------------------------------------------------------------- party mode

/**
 * A song started: the round about the previous song closes (it ended
 * early), and party mode opens the next one. Never throws.
 */
async function onSongStart(queue: GuildQueue, track: Track): Promise<void> {
  const round = rounds.get(queue.guild.id);
  if (round && (round.queue !== queue || round.songId !== track.id)) {
    if (round.queue !== queue) await cancel(round, "stopped");
    else await finish(round, "songChanged");
  }
  await maybeOpenPartyRound(queue, track);
}

async function maybeOpenPartyRound(queue: GuildQueue, track: Track): Promise<void> {
  const guildId = queue.guild.id;
  const settings = await withTimeout(GuildSettingsService.getInstance().getSettings(guildId), SETTINGS_TIMEOUT_MS, null);
  const open = () =>
    partyShouldOpen({
      enabled: settings?.partyMode === true,
      listeners: humans(queue).length,
      guessGame: isGuessGameQueue(queue),
      resumed: isResumedStart(queue, track),
      roundOpen: rounds.has(guildId) || opening.has(guildId)
    });
  if (!open()) return;

  opening.add(guildId);
  try {
    // The ballot goes under the song's panel, and counts the song autoplay is lining up.
    await PlayerPanelService.getInstance().idle(guildId);
    await ensureAutoplayNext(queue);
    if (queue.deleted || queue.currentTrack?.id !== track.id) return;
    const lengthMs = await lengthNow(queue);
    if (lengthMs === null) return;
    const candidates = await gatherCandidates(queue, null);
    if (candidates.length < MIN_CANDIDATES || queue.deleted || queue.currentTrack?.id !== track.id) return;
    const channel = await PlayerPanelService.getInstance().channelFor(queue);
    if (!channel || !("send" in channel)) return;
    await startRound(queue, candidates, { openedBy: null, source: "party", lengthMs }, (card) => channel.send(card as any));
  } finally {
    opening.delete(guildId);
  }
}

let attached = false;

/** Wire rounds to the player. Call once after the player exists (every instance runs its own rounds). */
export function attachPartyVotes(): void {
  if (attached) return;
  const player = DiscordPlayerService.getInstance().getPlayer();
  if (!player) return;
  attached = true;
  const quietly = (task: Promise<unknown>) => void task.catch((error) => console.error("[PartyVote] Player event failed:", error));

  player.events.on("playerStart", (queue, track) => quietly(onSongStart(queue, track)));
  player.events.on("emptyQueue", (queue) => {
    const round = rounds.get(queue.guild.id);
    if (round?.queue === queue) quietly(finish(round, "queueEnded"));
  });
  const onGone = (queue: GuildQueue) => {
    const round = rounds.get(queue.guild.id);
    if (round?.queue === queue) quietly(cancel(round, "stopped"));
  };
  player.events.on("queueDelete", onGone);
  player.events.on("disconnect", onGone);
}

// --------------------------------------------------------------- buttons

async function onVote(interaction: ButtonInteraction<"cached">, round: Round, choice: number): Promise<unknown> {
  const candidate = round.candidates[choice];
  if (!candidate) return interaction.reply({ content: `⌛ ${i18n.__("party.over")}`, flags: EPHEMERAL });
  const refused = (await serverRuleMessage(interaction, "party")) ?? (await voterRefusal(round.queue, interaction.member));
  if (refused) return interaction.reply({ content: refused, flags: EPHEMERAL, allowedMentions: NO_MENTIONS });
  if (round.over) return interaction.reply({ content: `⌛ ${i18n.__("party.over")}`, flags: EPHEMERAL });

  const title = `**${safeText(candidate.track.title, 80)}**`;
  const result = castVote(round.votes, interaction.user.id, choice);
  if (result === "same") return interaction.reply({ content: `🗳️ ${i18n.__mf("party.same", { title })}`, flags: EPHEMERAL });
  await interaction.update({ components: [renderOpen(round)], allowedMentions: NO_MENTIONS } as any);
  return interaction.followUp({ content: `🗳️ ${i18n.__mf(result === "new" ? "party.voted" : "party.changed", { title })}`, flags: EPHEMERAL });
}

/**
 * `party:<round>:<n>`: a vote. `party:open`: the 🗳️ button on the player
 * panel, opening a round like /party vote.
 */
registerComponentHandler("party", async (interaction, args) => {
  if (!isButton(interaction) || !interaction.inCachedGuild()) return;
  const [first, choice] = args;
  if (first === "open") {
    const refused = await serverRuleMessage(interaction, "party");
    if (refused) return interaction.reply({ content: refused, flags: EPHEMERAL });
    const queue = DiscordPlayerService.getInstance().getQueue(interaction.guildId);
    return voteFromInteraction(interaction, queue, null, "panel");
  }
  const round = byId.get(first ?? "");
  if (!round || round.over || round.guildId !== interaction.guildId) {
    return interaction.reply({ content: `⌛ ${i18n.__("party.over")}`, flags: EPHEMERAL });
  }
  return onVote(interaction, round, Number(choice));
});
