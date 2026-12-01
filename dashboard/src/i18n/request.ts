import { hasLocale } from "next-intl";
import { getRequestConfig } from "next-intl/server";
import { en } from "./catalog";
import { routing } from "./routing";

type Tree = { [key: string]: string | Tree };

/** English underneath every locale, so a key that is not translated yet still reads. */
function withFallback(base: Tree, over: Tree): Tree {
  const out: Tree = { ...base };
  for (const [key, value] of Object.entries(over)) {
    const current = out[key];
    out[key] =
      typeof value === "object" && typeof current === "object" ? withFallback(current, value) : value;
  }
  return out;
}

export default getRequestConfig(async ({ requestLocale }) => {
  const requested = await requestLocale;
  const locale = hasLocale(routing.locales, requested) ? requested : routing.defaultLocale;
  const messages =
    locale === "en"
      ? en
      : withFallback(en as unknown as Tree, (await import(`../../messages/${locale}.json`)).default as Tree);
  return {
    locale,
    messages,
    // A missing key falls back to its English text (above); never crash a page over one.
    onError(error) {
      if (process.env.NODE_ENV !== "production") console.warn(`[i18n] ${error.message}`);
    },
    getMessageFallback({ key, namespace }) {
      return namespace ? `${namespace}.${key}` : key;
    },
  };
});
