type Tree = { [key: string]: string | Tree };

/**
 * Subset of the catalog for NextIntlClientProvider: only the namespaces client
 * components read are serialized into the page, so marketing pages don't ship
 * the dashboard's strings. Paths are dotted ("landing.header").
 */
export function pickMessages(messages: unknown, paths: readonly string[]): Tree {
  const out: Tree = {};
  for (const path of paths) {
    const parts = path.split(".");
    let src: unknown = messages;
    for (const part of parts) src = src && typeof src === "object" ? (src as Tree)[part] : undefined;
    if (src === undefined) continue;
    let dst = out;
    parts.slice(0, -1).forEach((part) => {
      if (typeof dst[part] !== "object") dst[part] = {};
      dst = dst[part] as Tree;
    });
    dst[parts[parts.length - 1]] = src as Tree;
  }
  return out;
}
