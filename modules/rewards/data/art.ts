import { INK, printStyle } from "../../../services/levels/art";
import type { BadgeId, SkinId } from "../../../shared/rewards";

/**
 * Art direction of the Pass: badges are two-ink rubber stamps, the same family
 * as the tier stamps; skins are gig posters in the genre panels' print style.
 * Drawn once by scripts/levels/generateAssets.ts and shipped as webp in
 * assets/profile (bot) and dashboard/public/pass (site).
 */

export const BADGE_ART: Record<BadgeId, { subject: string; ink: string }> = {
  doors_open: { subject: "a pair of venue double doors swinging open with light beams pouring out", ink: INK.yellow },
  streak_3: { subject: "three matchsticks side by side, all lit", ink: INK.orange },
  streak_7: { subject: "a tall flame rising out of a vinyl record", ink: INK.orange },
  streak_30: { subject: "a vinyl record that is half sun with rays and half crescent moon", ink: INK.orange },
  hours_10: { subject: "a pair of big studio headphones", ink: INK.blue },
  hours_50: { subject: "an hourglass with musical notes falling through it instead of sand", ink: INK.blue },
  hours_200: { subject: "a lighthouse whose lamp room is a loudspeaker, with beams and waves", ink: INK.blue },
  requests_50: { subject: "a classic arched jukebox", ink: INK.magenta },
  requests_250: { subject: "a two-deck DJ turntable setup with a mixer seen from above", ink: INK.magenta },
  artists_25: { subject: "a wooden crate full of record sleeves", ink: INK.teal },
  artists_100: { subject: "a globe on a stand wearing headphones", ink: INK.teal },
  together_300: { subject: "a campfire with two acoustic guitars crossed behind it", ink: INK.green },
  full_week: { subject: "a concert ticket framed by a laurel wreath", ink: INK.green },
  podium: { subject: "a three-step winners' podium with a microphone stand on the top step and light beams", ink: INK.yellow },
  promoter_1: { subject: "a megaphone with bold sound rays, one gig poster pinned behind it", ink: INK.red },
  promoter_5: { subject: "a tour bus seen from the front with its headlights on", ink: INK.red },
  soundcheck: { subject: "a mixing desk fader section with a wrench crossed over it", ink: INK.violet },
  early: { subject: "a rooster crowing on top of a loudspeaker with a rising sun behind", ink: INK.violet },
  encore: { subject: "fireworks bursting over a small festival stage", ink: INK.magenta },
  weekend: { subject: "a big striped festival tent with pennant flags", ink: INK.teal }
};

export function badgePrompt(id: BadgeId): string {
  const { subject, ink } = BADGE_ART[id];
  return (
    `Square emblem for a music listener's award badge. A rubber-stamp style badge: ${subject}, inside a circular scalloped stamp border with two small stars. ` +
    `Two flat inks only: ${ink} and near-black #151515. The scalloped border is solid ${ink}, then a thin near-black ring; ` +
    "the field inside the ring is left bare and unprinted, with only the drawing on it. Distressed rubber-stamp texture, slight ink gaps and slight misregistration. " +
    "Bold simple graphic shapes, one clear object, readable at 48 pixels. No text, no letters, no numbers, no faces, no glow, no gradients. " +
    "Transparent background, the badge centred with a small margin."
  );
}

export const SKIN_ART: Record<SkinId, { subject: string; inks: [string, string] }> = {
  booth: { subject: "a small festival ticket booth at dusk with a glowing window, a striped awning and strings of bulbs overhead.", inks: [INK.red, INK.yellow] },
  radio: { subject: "a tall lattice radio tower on a hill at night sending concentric waves over a sleeping town, a big moon and a few stars.", inks: [INK.violet, INK.yellow] },
  crates: { subject: "a record shop seen from above, rows of wooden crates full of colourful record sleeves, one record half pulled out.", inks: [INK.teal, INK.orange] },
  rooftop: { subject: "an empty rooftop stage at sunset with a drum kit and amplifiers, water towers and city roofs behind.", inks: [INK.orange, INK.blue] },
  tourbus: { subject: "a tour bus driving a winding desert road under a huge sun, with instrument cases strapped to its roof.", inks: [INK.red, INK.ochre] },
  fireworks: { subject: "huge fireworks bursting over a big festival main stage and a dark crowd seen from behind as simple silhouettes.", inks: [INK.magenta, INK.blue] },
  campground: { subject: "a festival campground at night, rows of tents lit from inside, a campfire with a guitar beside it, a distant stage glowing.", inks: [INK.green, INK.orange] }
};

export function skinPrompt(id: SkinId): string {
  const { subject, inks } = SKIN_ART[id];
  return `Tall vertical poster illustration for a collectible skin of a music listening card. Subject: ${subject} ${printStyle(...inks)}`;
}
