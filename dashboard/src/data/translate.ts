/**
 * Copy for the data modules (commands, command manuals, alternatives) lives in
 * messages/en/<namespace>.json, keyed by command id or page slug. The modules
 * build their exports through a `Translate` function: the English one below for
 * the plain exports (sitemap, tests, the site assistant), or a page's next-intl
 * translator for the visitor's language.
 *
 * Relative imports only: vitest loads these files without the "@/" alias.
 */
import { createTranslator } from "next-intl";

export type TranslateValues = Record<string, string | number>;

/** A translator for keys built at runtime (`docs.${slug}.title`). */
export type Translate = (key: string, values?: TranslateValues) => string;

/** English ICU-formatted text from a catalog file, outside any request (no next-intl config needed). */
export function englishTranslator(namespace: string, messages: object): Translate {
  const t = createTranslator({
    locale: "en",
    messages: { [namespace]: messages } as never,
    namespace: namespace as never,
  });
  return t as unknown as Translate;
}

/**
 * A page's typed next-intl translator (`await getTranslations("commandsData")`)
 * as a `Translate`: the data modules address copy by slug, which the typed key
 * union can't express.
 */
export function asTranslate(t: unknown): Translate {
  return t as Translate;
}
