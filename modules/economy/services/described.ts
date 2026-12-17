import { descriptionLocalizations, i18n } from "../../../utils/i18n";

/**
 * A builder's description from a locale key, with its translations: what
 * the core commands write as `.setDescription(i18n.__(k))
 * .setDescriptionLocalizations(descriptionLocalizations(k) ?? {})`.
 */
interface Describable {
  setDescription(description: string): this;
  setDescriptionLocalizations(localizations: Record<string, string> | null): this;
}

export function described<T extends Describable>(builder: T, key: string): T {
  return builder.setDescription(i18n.__(key)).setDescriptionLocalizations(descriptionLocalizations(key) ?? null);
}
