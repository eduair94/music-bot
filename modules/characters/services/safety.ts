/**
 * A cheap first screen before anything reaches Claude or an image model.
 * It refuses the clearest cases without spending a call; the real guard is
 * the rules every prompt carries (services/prompts.ts), Claude's own refusals,
 * the character review on create/edit, and the image providers' safe modes.
 *
 * Words are matched whole, in English, Spanish and Portuguese (the bot's
 * biggest languages). False negatives are fine here; false positives on
 * everyday music talk are not ("A minor", "Kid Cudi", "nu metal"), so the
 * lists stay short and a word about minors only counts with a sexual one.
 */

export type ScreenResult = "minors" | "sexual" | null;

const MINOR =
  /\b(?:child|children|kid|kids|minors|underage|under-age|preteen|pre-teen|toddler|loli|shota|schoolgirl|schoolboy|ni[ñn]a|ni[ñn]o|ni[ñn]os|menor(?:es)? de edad|crian[çc]a|crian[çc]as|(?:[1-9]|1[0-7])\s*(?:yo|y\/o|years?\s*old|a[ñn]os|anos))\b/i;

const SEXUAL =
  /\b(?:sex|sexual|nude|nudes|naked|nsfw|porn|porno|pornographic|erotic|erotica|hentai|lewd|onlyfans|fetish|desnud[oa]s?|sexo|er[óo]tic[oa]s?|nua|nuas|pornograf[íi]a)\b/i;

/** Sexual content involving minors in a chat message or a character: always refused. */
export function screenText(text: string): ScreenResult {
  return SEXUAL.test(text) && MINOR.test(text) ? "minors" : null;
}

/**
 * An image prompt: sexual content involving minors, and (NSFW is off
 * everywhere) any sexual or nude image.
 */
export function screenImagePrompt(text: string): ScreenResult {
  if (screenText(text)) return "minors";
  return SEXUAL.test(text) ? "sexual" : null;
}
