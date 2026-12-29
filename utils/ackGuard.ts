import { ChatInputCommandInteraction, GuildMember, MessageFlags } from "discord.js";
import { voiceBarriers } from "./voiceAccess";

/**
 * Discord drops a command that gets no answer within 3 seconds: the member
 * reads "The application did not respond", and nothing the bot sends later
 * reaches them. A command that asks for music looks several things up
 * before it answers (settings, permissions, the fleet), and one slow lookup
 * was enough: 2026-12-25, two /play_spotify answered at 3.3 and 3.5 s; the
 * member typed both again, and the song and a 16-song playlist were queued
 * twice.
 *
 * `guardAck` answers "Bypass is thinking…" by itself when the command has
 * not answered in time. From then on the command's own `reply` and
 * `deferReply` work as before: the first fills the answer in, the second
 * has nothing left to do. A `followUp` said before any answer (a refusal by
 * the router) fills it in too. A private one never lands in a public
 * answer: it takes its place.
 */

/** How long after the member sent the command it may go unanswered; the rest of the 3 s is for the answer to arrive. */
export const ACK_AFTER_MS = 1500;

/** Commands that ask for music: guarded, in private when the member is not where the bot can play. */
const MUSIC_COMMANDS = new Set(["play", "playnext", "playnow", "play_file", "play_spotify", "radio", "station", "podcast", "ai"]);

/**
 * The commands guarded. /playlists answers everyone in the channel, wherever
 * the member is: 2026-12-29, the first two commands of a new server (copy and
 * import) got no answer for 9 s and Discord told the member both had failed.
 *
 * Every other command is only timed (`takeAck`). Answering for one of those
 * needs a look at it first: a public "thinking…" would show an answer it
 * means to keep private, and a private one would hide a /duel from the rival.
 */
export const GUARDED_COMMANDS = new Set([...MUSIC_COMMANDS, "playlists"]);

interface AckState {
  /** The guard answered before the command did. */
  auto: boolean;
  /** Time from the member sending the command to the first answer leaving here. */
  sentMs?: number;
  /** The same, to Discord having taken it. The difference is Discord's (and the network's). */
  ackMs?: number;
}

const states = new WeakMap<object, AckState>();

/** The guard answered this command, and nothing has been said in that answer yet but "thinking…". */
export function wasAutoAcked(interaction: object): boolean {
  return Boolean(states.get(interaction)?.auto);
}

/** Whether the command still has its first words to say: `reply` then keeps a private answer private, `editReply` would not. */
export function isUnanswered(interaction: { deferred: boolean; replied: boolean }): boolean {
  return !interaction.replied && (!interaction.deferred || wasAutoAcked(interaction));
}

/** How long the member waited for a first sign of life, and whether it was the guard's. For the command's event. */
export function takeAck(interaction: object): { ackMs?: number; ackSentMs?: number; autoAck?: boolean } {
  const state = states.get(interaction);
  states.delete(interaction);
  return { ackMs: state?.ackMs, ackSentMs: state?.sentMs, autoAck: state?.auto || undefined };
}

/** Discord no longer knows the interaction: it was answered too late, and the member was told it failed. */
export function isExpiredInteraction(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 10062;
}

/**
 * Whether the first answer is a private notice about where the member is:
 * outside voice, or in a channel the bot can't play in (utils/playFlow
 * `awaitVoiceJoin`, `awaitOpenChannel`).
 */
function startsPrivately(interaction: ChatInputCommandInteraction<"cached">): boolean {
  const channel = (interaction.member as GuildMember).voice?.channel;
  return !channel || voiceBarriers(channel, interaction.guild.members.me).length > 0;
}

/** Call as soon as the command arrives. */
export function guardAck(interaction: ChatInputCommandInteraction): void {
  if (!interaction.inCachedGuild()) return;

  const state: AckState = { auto: false };
  states.set(interaction, state);
  const deferReply = interaction.deferReply.bind(interaction) as (options?: unknown) => Promise<unknown>;
  const reply = interaction.reply.bind(interaction) as (options: unknown) => Promise<unknown>;
  const followUp = interaction.followUp.bind(interaction) as (options: unknown) => Promise<unknown>;
  const age = () => Date.now() - interaction.createdTimestamp;
  const timed = async (send: () => Promise<unknown>) => {
    const sentMs = Math.max(0, age());
    const result = await send();
    state.sentMs ??= sentMs;
    state.ackMs ??= Math.max(0, age());
    return result;
  };

  if (!GUARDED_COMMANDS.has(interaction.commandName)) {
    const watched = interaction as unknown as Record<"deferReply" | "reply", (options?: any) => Promise<unknown>>;
    watched.deferReply = (options) => timed(() => deferReply(options));
    watched.reply = (options) => timed(() => reply(options));
    return;
  }

  let pending: Promise<void> | null = null;
  let privately = false;
  const timer = setTimeout(
    () => {
      privately = MUSIC_COMMANDS.has(interaction.commandName) && startsPrivately(interaction);
      pending = timed(() => deferReply(privately ? { flags: MessageFlags.Ephemeral } : {})).then(
        () => void (state.auto = true),
        (error) => console.warn(`[Bot] /${interaction.commandName}: could not answer in time:`, (error as Error)?.message ?? error)
      );
    },
    Math.min(ACK_AFTER_MS, Math.max(0, ACK_AFTER_MS - age()))
  );
  timer.unref?.();

  /** The command answers now: the guard stands down, or is waited for when it is already answering. */
  const answering = async () => {
    clearTimeout(timer);
    await pending;
  };
  /** The first words of the answer the guard opened; private ones take the place of a public answer. */
  const fillIn = async (options: any) => {
    if (typeof options === "string") return interaction.editReply(options);
    const { flags, ephemeral, ...rest } = options;
    if ((ephemeral || Number(flags ?? 0) & MessageFlags.Ephemeral) && !privately) {
      // "Thinking…" would stay in the channel (as in services/fleet/dispatcher `refuse`).
      await interaction.deleteReply().catch(() => undefined);
      return followUp(options);
    }
    return interaction.editReply({ ...rest, flags: Number(flags ?? 0) & ~MessageFlags.Ephemeral || undefined });
  };
  const guarded = interaction as unknown as Record<"deferReply" | "reply" | "followUp", (options?: any) => Promise<unknown>>;
  guarded.deferReply = async (options) => {
    await answering();
    // The command defers once; discord.js refuses a second time, as it would without the guard.
    if (state.auto && interaction.deferred && !interaction.replied) return undefined;
    return timed(() => deferReply(options));
  };
  guarded.reply = async (options) => {
    await answering();
    return state.auto && !interaction.replied ? fillIn(options) : timed(() => reply(options));
  };
  guarded.followUp = async (options) => {
    await answering();
    return state.auto && !interaction.replied ? fillIn(options) : followUp(options);
  };
}
