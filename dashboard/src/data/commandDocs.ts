/**
 * One manual page per high-intent command, served at /commands/<slug>.
 *
 * Every statement in these pages was checked against the bot's source: the
 * command in commands/, the services it calls (services/discordPlayer.ts,
 * playFlow, effects, autoplay, radio, lyrics, stay247, playerPanel, queueView)
 * and the permission rules in shared/permissions.ts. When a behaviour changes
 * there, change it here too; leave a fact out rather than guess.
 *
 * This file holds the structure (slugs, option names and types, example
 * inputs, related pages). The prose is in messages/en/commandsData.json under
 * docs.<slug>: title, description, summary, intro.<n>, options.<option>,
 * subcommands.<name>.description / .options.<option>, examples.<n> (the result
 * of the n-th example input), permissions.<n>, premium, limits.<n> and
 * dashboard. Lists are numbered from 0 in page order; `commandDocs` is the
 * English text, `localizeCommandDocs(t)` the same pages in a page's language.
 *
 * Inline formatting: text in `backticks` renders as code, and as a command
 * (amber slash) when it starts with "/".
 *
 * Server-only data: pass small derived values (like `commandPageSlugs`) to
 * client components, never this module, so the prose stays out of client JS.
 */

import copy from "../../messages/en/commandsData.json";
import { englishTranslator, type Translate } from "./translate";

export type CommandOptionType = "text" | "true/false" | "whole number" | "file" | "choice" | "member";

/** Key of an option type's label under commandsData.page.optionTypes. */
export const OPTION_TYPE_KEY: Record<CommandOptionType, string> = {
  text: "text",
  "true/false": "boolean",
  "whole number": "integer",
  file: "file",
  choice: "choice",
  member: "member",
};

export interface CommandDocOption {
  name: string;
  type: CommandOptionType;
  required: boolean;
  description: string;
  /** The values Discord offers, as members see them. */
  choices?: string[];
  /** Discord suggests values while you type. */
  autocomplete?: boolean;
}

export interface CommandDocSubcommand {
  name: string;
  description: string;
  options: CommandDocOption[];
}

export interface CommandDocExample {
  input: string;
  result: string;
}

export interface CommandDoc {
  /** URL segment: /commands/<slug>. */
  slug: string;
  /** The slash command as typed, e.g. "/play". Must exist in data/commands.ts and commands/. */
  command: string;
  /** <title> and h1. */
  title: string;
  /** Meta description, at most 155 characters, no backticks. */
  description: string;
  /** One line for lists of related commands. */
  summary: string;
  /** Syntax line. */
  usage: string;
  /** What it does and when to use it. At least 60 words in all. */
  intro: string[];
  options: CommandDocOption[];
  /** For commands made of subcommands (/effects): shown instead of `options`. */
  subcommands?: CommandDocSubcommand[];
  examples: CommandDocExample[];
  /** Who may use it: voice channel, permission rules, Discord permissions. */
  permissions: string[];
  /** Premium gating, or that none applies. */
  premium: string;
  limits: string[];
  /** The web dashboard's equivalent, when it has one. */
  dashboard?: string;
  /** Slugs of other command pages. */
  related: string[];
}

type OptionShape = Omit<CommandDocOption, "description">;

/** A page without its prose: the prose comes from the catalog (see the top of this file). */
interface DocShape {
  slug: string;
  command: string;
  usage: string;
  options: OptionShape[];
  subcommands?: { name: string; options: OptionShape[] }[];
  /** Example inputs; their results are docs.<slug>.examples.<n>. */
  examples: string[];
  related: string[];
}

/** The English catalog entry of one page, for the list lengths and optional fields. */
interface DocCopy {
  intro: Record<string, string>;
  permissions: Record<string, string>;
  limits?: Record<string, string>;
  dashboard?: string;
}

const DOC_COPY = copy.docs as unknown as Record<string, DocCopy>;

const shapes: DocShape[] = [
  {
    slug: "play",
    command: "/play",
    usage: "/play song:<name or link> [next:True] [source:YouTube|SoundCloud]",
    options: [
      { name: "song", type: "text", required: true, autocomplete: true },
      { name: "next", type: "true/false", required: false },
      { name: "source", type: "choice", required: false, choices: ["YouTube", "SoundCloud"] },
    ],
    examples: [
      "/play song:Daft Punk One More Time",
      "/play song:https://www.youtube.com/playlist?list=…",
      "/play song:https://deezer.com/album/… next:True",
      "/play song:lofi beats source:SoundCloud",
    ],
    related: ["search", "play-spotify", "play-file", "queue", "radio", "nowplaying", "skip"],
  },
  {
    slug: "search",
    command: "/search",
    usage: "/search query:<text>",
    options: [
      { name: "query", type: "text", required: true },
    ],
    examples: [
      "/search query:bohemian rhapsody",
      "/search query:lofi hip hop",
    ],
    related: ["play", "queue", "play-file"],
  },
  {
    slug: "radio",
    command: "/radio",
    usage: "/radio [song:<song or artist>] [station:<genre>] [prompt:<description>]",
    options: [
      { name: "song", type: "text", required: false, autocomplete: true },
      { name: "station", type: "choice", required: false, choices: ["Pop", "Rock", "Hip-hop", "Latin / Reggaeton", "Rock en español", "Electronic", "Lo-fi", "Chill", "R&B", "Indie", "Metal", "Jazz", "Classical", "80s hits", "2000s hits", "K-pop", "Anime", "Reggae"] },
      { name: "prompt", type: "text", required: false },
    ],
    examples: [
      "/radio",
      "/radio song:Arctic Monkeys",
      "/radio station:Lo-fi",
      "/radio prompt:rainy night jazz",
    ],
    related: ["ai", "autoplay", "station", "play", "queue", "skip"],
  },
  {
    slug: "station",
    command: "/station",
    usage: "/station [name:<station>] [country:<country>] [genre:<genre>] [state:<state>]",
    options: [
      { name: "name", type: "text", required: false, autocomplete: true },
      { name: "country", type: "text", required: false, autocomplete: true },
      { name: "genre", type: "text", required: false, autocomplete: true },
      { name: "state", type: "text", required: false, autocomplete: true },
    ],
    examples: ["/station name:BBC Radio 1", "/station name:FIP country:France genre:jazz", "/station name:Lofi Girl", "/station country:US state:Texas genre:country"],
    related: ["radio", "play", "247", "queue"],
  },
  {
    slug: "podcast",
    command: "/podcast",
    usage: "/podcast show:<podcast> [episode:<episode>] [more:<1-10>]",
    options: [
      { name: "show", type: "text", required: true, autocomplete: true },
      { name: "episode", type: "text", required: false, autocomplete: true },
      { name: "more", type: "whole number", required: false },
    ],
    examples: ["/podcast show:The Daily", "/podcast show:The Daily episode:election", "/podcast show:Hardcore History more:3"],
    related: ["play", "queue", "seek", "skip", "play-spotify"],
  },
  {
    slug: "play-spotify",
    command: "/play_spotify",
    usage: "/play_spotify query:<song, artist or Spotify link>",
    options: [{ name: "query", type: "text", required: true }],
    examples: [
      "/play_spotify query:Blinding Lights The Weeknd",
      "/play_spotify query:https://open.spotify.com/playlist/…",
      "/play_spotify query:https://open.spotify.com/album/…",
      "/play_spotify query:https://open.spotify.com/episode/…",
    ],
    related: ["play", "podcast", "queue", "autoplay", "radio"],
  },
  {
    slug: "lyrics",
    command: "/lyrics",
    usage: "/lyrics [query:<song>] [private:True]",
    options: [
      { name: "query", type: "text", required: false },
      { name: "private", type: "true/false", required: false },
    ],
    examples: [
      "/lyrics",
      "/lyrics query:Bohemian Rhapsody Queen",
      "/lyrics private:True",
    ],
    related: ["nowplaying", "play", "queue"],
  },
  {
    slug: "effects",
    command: "/effects",
    usage: "/effects <effect> [enabled:True|False]",
    options: [],
    subcommands: [
      { name: "bassboost", options: [{ name: "level", type: "choice", required: false, choices: ["Off", "Low", "Medium", "High"] }] },
      { name: "nightcore", options: [{ name: "enabled", type: "true/false", required: false }] },
      { name: "vaporwave", options: [{ name: "enabled", type: "true/false", required: false }] },
      { name: "8d", options: [{ name: "enabled", type: "true/false", required: false }] },
      { name: "karaoke", options: [{ name: "enabled", type: "true/false", required: false }] },
      { name: "lofi", options: [{ name: "enabled", type: "true/false", required: false }] },
      { name: "tremolo", options: [{ name: "enabled", type: "true/false", required: false }] },
      { name: "vibrato", options: [{ name: "enabled", type: "true/false", required: false }] },
      { name: "pulsator", options: [{ name: "enabled", type: "true/false", required: false }] },
      { name: "haas", options: [{ name: "enabled", type: "true/false", required: false }] },
      { name: "surrounding", options: [{ name: "enabled", type: "true/false", required: false }] },
      { name: "reverse", options: [{ name: "enabled", type: "true/false", required: false }] },
      { name: "distortion", options: [{ name: "enabled", type: "true/false", required: false }] },
      { name: "list", options: [] },
      { name: "clear", options: [] },
    ],
    examples: [
      "/effects bassboost level:High",
      "/effects nightcore",
      "/effects 8d enabled:True",
      "/effects clear",
    ],
    related: ["volume", "nowplaying", "play", "loop"],
  },
  {
    slug: "247",
    command: "/247",
    usage: "/247 [enabled:True|False]",
    options: [
      { name: "enabled", type: "true/false", required: false },
    ],
    examples: [
      "/247",
      "/247 enabled:False",
    ],
    related: ["autoplay", "radio", "nowplaying"],
  },
  {
    slug: "volume",
    command: "/volume",
    usage: "/volume [volume:<0-100>]",
    options: [
      { name: "volume", type: "whole number", required: false },
    ],
    examples: [
      "/volume",
      "/volume volume:50",
      "/volume volume:90",
    ],
    related: ["effects", "nowplaying", "play"],
  },
  {
    slug: "queue",
    command: "/queue",
    usage: "/queue [page:<number>]",
    options: [
      { name: "page", type: "whole number", required: false },
    ],
    examples: [
      "/queue",
      "/queue page:3",
    ],
    related: ["nowplaying", "shuffle", "skip", "loop", "play", "history"],
  },
  {
    slug: "loop",
    command: "/loop",
    usage: "/loop [mode:Off|This song|Whole queue]",
    options: [
      { name: "mode", type: "choice", required: false, choices: ["Off", "This song", "Whole queue"] },
    ],
    examples: [
      "/loop mode:This song",
      "/loop",
      "/loop mode:Off",
    ],
    related: ["queue", "autoplay", "nowplaying", "skip"],
  },
  {
    slug: "shuffle",
    command: "/shuffle",
    usage: "/shuffle",
    options: [],
    examples: [
      "/shuffle",
      "/shuffle",
    ],
    related: ["queue", "loop", "play", "skip"],
  },
  {
    slug: "skip",
    command: "/skip",
    usage: "/skip",
    options: [],
    examples: [
      "/skip",
      "/skip",
    ],
    related: ["voteskip", "queue", "nowplaying", "loop"],
  },
  {
    slug: "voteskip",
    command: "/voteskip",
    usage: "/voteskip",
    options: [],
    examples: [
      "/voteskip",
      "/voteskip",
      "/voteskip",
    ],
    related: ["skip", "queue", "nowplaying"],
  },
  {
    slug: "nowplaying",
    command: "/nowplaying",
    usage: "/nowplaying",
    options: [],
    examples: [
      "/nowplaying",
      "/nowplaying",
    ],
    related: ["queue", "lyrics", "skip", "volume", "loop"],
  },
  {
    slug: "autoplay",
    command: "/autoplay",
    usage: "/autoplay [enabled:True|False] [default:True]",
    options: [
      { name: "enabled", type: "true/false", required: false },
      { name: "default", type: "true/false", required: false },
    ],
    examples: [
      "/autoplay",
      "/autoplay enabled:True default:True",
      "/autoplay enabled:False",
    ],
    related: ["radio", "loop", "queue", "247"],
  },
  {
    slug: "seek",
    command: "/seek",
    usage: "/seek time:<time>",
    options: [
      { name: "time", type: "text", required: true },
    ],
    examples: [
      "/seek time:1:30",
      "/seek time:45",
      "/seek time:2m",
      "/seek time:10:00",
    ],
    related: ["nowplaying", "loop", "queue"],
  },
  {
    slug: "play-file",
    command: "/play_file",
    usage: "/play_file file:<audio file> [title:<text>]",
    options: [
      { name: "file", type: "file", required: true },
      { name: "title", type: "text", required: false },
    ],
    examples: [
      "/play_file file:demo.mp3",
      "/play_file file:mix.flac title:Friday mix",
      "/play_file file:notes.pdf",
    ],
    related: ["play", "queue", "search"],
  },
  {
    slug: "ai",
    command: "/ai",
    usage: "/ai <playlist|radio> prompt:<description> [count:<5-50>] [play:True|False] [next:True]",
    options: [],
    subcommands: [
      { name: "playlist", options: [{ name: "prompt", type: "text", required: true }, { name: "count", type: "whole number", required: false }, { name: "play", type: "true/false", required: false }, { name: "next", type: "true/false", required: false }] },
      { name: "radio", options: [{ name: "prompt", type: "text", required: true }] },
    ],
    examples: [
      "/ai playlist prompt:upbeat 2000s pop for a road trip",
      "/ai playlist prompt:calm piano for studying count:40 play:False",
      "/ai playlist prompt:songs for a sunset next:True",
      "/ai radio prompt:rainy night jazz",
    ],
    related: ["radio", "play", "autoplay", "queue"],
  },
  {
    slug: "guess",
    command: "/guess",
    usage: "/guess <start|stop|leaderboard> [rounds:<3-15>] [genre:<genre>] [period:<period>]",
    options: [],
    subcommands: [
      { name: "start", options: [{ name: "rounds", type: "whole number", required: false }, { name: "genre", type: "choice", required: false, choices: ["Top hits", "Pop", "Rock", "Hip-hop", "Latin", "Electronic", "80s", "90s", "2000s"] }] },
      { name: "stop", options: [] },
      { name: "leaderboard", options: [{ name: "period", type: "choice", required: false, choices: ["This month", "All time"] }] },
    ],
    examples: [
      "/guess start",
      "/guess start rounds:10 genre:80s",
      "/guess stop",
      "/guess leaderboard period:All time",
    ],
    related: ["play", "nowplaying", "247"],
  },
  {
    slug: "history",
    command: "/history",
    usage: "/history [user:<member>]",
    options: [
      { name: "user", type: "member", required: false },
    ],
    examples: [
      "/history",
      "/history user:@Alex",
      "/history",
    ],
    related: ["queue", "play", "nowplaying"],
  },
  {
    slug: "setup",
    command: "/setup",
    usage: "/setup",
    options: [],
    examples: [
      "/setup",
      "/setup",
      "/setup",
    ],
    related: ["voteskip", "autoplay", "volume"],
  },
];

function build(shape: DocShape, t: Translate): CommandDoc {
  const key = `docs.${shape.slug}`;
  const en = DOC_COPY[shape.slug];
  const list = (field: "intro" | "permissions" | "limits") =>
    Object.keys(en[field] ?? {}).map((n) => t(`${key}.${field}.${n}`));
  const option = (prefix: string) => (o: OptionShape): CommandDocOption => ({
    ...o,
    description: t(`${prefix}.options.${o.name}`),
  });
  return {
    slug: shape.slug,
    command: shape.command,
    title: t(`${key}.title`),
    description: t(`${key}.description`),
    summary: t(`${key}.summary`),
    usage: shape.usage,
    intro: list("intro"),
    options: shape.options.map(option(key)),
    ...(shape.subcommands && {
      subcommands: shape.subcommands.map((sub) => ({
        name: sub.name,
        description: t(`${key}.subcommands.${sub.name}.description`),
        options: sub.options.map(option(`${key}.subcommands.${sub.name}`)),
      })),
    }),
    examples: shape.examples.map((input, n) => ({ input, result: t(`${key}.examples.${n}`) })),
    permissions: list("permissions"),
    premium: t(`${key}.premium`),
    limits: list("limits"),
    ...(en.dashboard !== undefined && { dashboard: t(`${key}.dashboard`) }),
    related: shape.related,
  };
}

/**
 * Every page in a page's language: pass a translator for the commandsData
 * namespace, e.g. `asTranslate(await getTranslations("commandsData"))`.
 */
export function localizeCommandDocs(t: Translate): CommandDoc[] {
  return shapes.map((shape) => build(shape, t));
}

/** The pages in English (sitemap, tests, the site assistant). */
export const commandDocs: CommandDoc[] = localizeCommandDocs(englishTranslator("commandsData", copy));

/** Command → page slug, small enough to hand to client components. */
export const commandPageSlugs: Record<string, string> = Object.fromEntries(
  shapes.map((doc) => [doc.command, doc.slug])
);

/** One page, in English, or in a page's language when `t` is given. */
export function getCommandDoc(slug: string, t?: Translate): CommandDoc | undefined {
  const shape = shapes.find((doc) => doc.slug === slug);
  if (!shape) return undefined;
  return t ? build(shape, t) : commandDocs.find((doc) => doc.slug === slug);
}
