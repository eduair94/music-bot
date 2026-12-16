import type { GenrePanel, TierId } from "./logic";

/**
 * The card's art direction, shared by the asset pack prompts
 * (scripts/levels/generateAssets.mjs) and the personal poster (poster.ts):
 * screen-printed gig posters in the festival-bill inks.
 */

export const INK = {
  red: "vermilion red #e8402a",
  blue: "cobalt blue #2a5bd7",
  yellow: "golden yellow #f5b700",
  green: "leaf green #1f9d55",
  magenta: "magenta #c2187a",
  teal: "deep teal #0f8a8a",
  orange: "tangerine orange #f07d16",
  violet: "violet #7c4ddb",
  ochre: "warm ochre #9a7300",
  grey: "near-grey #6b665d"
} as const;

export function printStyle(inkA: string, inkB: string): string {
  return (
    `Style: screen-printed gig poster art, risograph print texture, exactly three flat inks plus the bare paper: ${inkA}, ${inkB} and near-black #151515, ` +
    "on warm off-white paper stock #f2ede4. Visible paper grain, slight ink misregistration, halftone shading, bold simple graphic shapes, hand-cut feel. " +
    "Absolutely no text, letters, numbers, logos, signatures or human faces. Keep the bottom quarter calmer with more bare paper."
  );
}

export const GENRE_ART: Record<GenrePanel, { label: string; subject: string; inks: [string, string] }> = {
  pop: { label: "POP", subject: "a big glossy bubblegum heart, starbursts, sparkles and a retro handheld microphone with a coiled cable.", inks: [INK.magenta, INK.yellow] },
  hiphop: { label: "HIP-HOP", subject: "a boombox with big speaker cones, a turntable with a spinning vinyl record and a tonearm, and a row of city rooftops.", inks: [INK.orange, INK.blue] },
  rock: { label: "ROCK", subject: "a close crop of an electric guitar headstock and tuning pegs diving in from the top, jagged lightning bolts, and a stack of guitar amplifier cabinets with speaker cones below.", inks: [INK.red, INK.blue] },
  electronic: { label: "ELECTRONIC", subject: "a synthesizer front panel with knobs and sliders, concentric sound-wave rings, an oscilloscope waveform and a perspective laser grid.", inks: [INK.teal, INK.violet] },
  latin: { label: "LATIN", subject: "a pair of conga drums, maracas, a güiro, big palm fronds and a low setting sun with rays.", inks: [INK.orange, INK.green] },
  rnb: { label: "R&B", subject: "a vintage ribbon microphone on a stand, a crescent moon, long-stemmed roses and smooth flowing curves like silk.", inks: [INK.violet, INK.red] },
  metal: { label: "METAL", subject: "jagged mountain peaks, heavy chains, a flying-V guitar body silhouette, storm clouds and a lightning strike.", inks: [INK.red, INK.grey] },
  indie: { label: "INDIE", subject: "a cassette tape with its loose ribbon, a bicycle wheel, a potted houseplant and a bedroom window with string lights.", inks: [INK.green, INK.yellow] },
  jazz: { label: "JAZZ and SOUL", subject: "a curving saxophone with keys, curls of smoke, a few piano keys at an angle and the scroll of an upright bass.", inks: [INK.blue, INK.yellow] },
  classical: { label: "CLASSICAL", subject: "the scroll and f-holes of a violin, a raised grand piano lid, music staff lines sweeping across and a stone column.", inks: [INK.blue, INK.ochre] },
  asiapop: { label: "K-POP and J-POP", subject: "glowing concert lightsticks held up, big stars, cherry blossom petals and a neon city skyline.", inks: [INK.magenta, INK.teal] },
  country: { label: "COUNTRY and FOLK", subject: "an acoustic guitar leaning on a fence, rolling hills and mountains, wheat stalks and a small campfire under stars.", inks: [INK.ochre, INK.green] },
  mixed: { label: "ALL GENRES", subject: "a fan of vinyl records of different sizes, a vintage radio tuning dial and a pair of headphones.", inks: [INK.red, INK.blue] }
};

/** Prompt for a genre panel of the asset pack. */
export function genrePanelPrompt(panel: GenrePanel): string {
  const art = GENRE_ART[panel];
  return `Tall vertical poster illustration for the ${art.label} genre panel of a music listening card. Subject: ${art.subject} ${printStyle(...art.inks)}`;
}

export const TIER_ART: Record<TierId, { name: string; subject: string; ink: string; scene: string }> = {
  ticket: { name: "Ticket Holder", subject: "a torn concert ticket stub with a perforated edge", ink: "near-black #151515", scene: "a ticket booth at the gates" },
  frontrow: { name: "Front Row", subject: "a crowd barrier with raised hands and a pair of drumsticks crossed above", ink: INK.red, scene: "the front row at the crowd barrier" },
  backstage: { name: "Backstage", subject: "a backstage access laminate pass hanging from a lanyard clip", ink: INK.blue, scene: "a backstage corridor with flight cases and a glowing stage door" },
  sidestage: { name: "Side Stage", subject: "a stage monitor wedge speaker with a microphone stand", ink: INK.green, scene: "the view from the side of a stage, monitor wedges and cables in the foreground" },
  mainstage: { name: "Main Stage", subject: "a big concert stage with a lighting truss and spotlights beaming", ink: INK.violet, scene: "a huge main stage under lighting trusses and beams" },
  headliner: { name: "Headliner", subject: "a crown above a big star with spotlight beams", ink: INK.magenta, scene: "a headliner's stage seen from the crowd, a sea of lights and falling confetti" }
};

/** Prompt for a tier stamp of the asset pack (transparent background). */
export function tierStampPrompt(tier: TierId): string {
  const art = TIER_ART[tier];
  return (
    `Square emblem for a music bot level tier called ${art.name}. A rubber-stamp style badge: ${art.subject}, inside a circular scalloped stamp border with two small stars. ` +
    `One flat ink colour, ${art.ink}, with distressed rubber-stamp texture and slight ink gaps. No text, no letters, no numbers. Transparent background, the badge centred with a small margin.`
  );
}

/**
 * The personal poster: the person's top genres blended into one scene, set
 * where their tier stands at a festival. No artist names or likenesses.
 */
export function personalPosterPrompt(genres: GenrePanel[], tier: TierId, tierInk: string): string {
  const picks = (genres.length ? genres : ["mixed" as const]).slice(0, 3).map((g) => GENRE_ART[g]);
  const worlds = picks.map((p) => `${p.label.toLowerCase()} (${p.subject.replace(/\.$/, "")})`).join("; ");
  const inkB = picks[0].inks[0] === tierInk ? picks[0].inks[1] : picks[0].inks[0];
  return (
    "Tall vertical one-of-a-kind gig poster illustration for one music fan's personal listening card. " +
    `Blend the worlds of the music they love into a single scene: ${worlds}. ` +
    `Set it at ${TIER_ART[tier].scene}. Make it feel personal and celebratory, a reward for many hours of listening. ` +
    printStyle(tierInk, inkB)
  );
}
