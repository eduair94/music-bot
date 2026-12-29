/**
 * Text as a search compares it: full-width letters, digits and spaces as
 * plain ones ("ｐｌａｙ", as a Japanese keyboard types it), no capitals, no
 * accents ("musica" finds "música"), which includes the marks of Arabic.
 */
function searchable(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f\u064b-\u065f]/g, "");
}

/** Whether every word of `query` is somewhere in `fields`. An empty query matches everything. */
export function matchesSearch(fields: readonly string[], query: string): boolean {
  const words = searchable(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = searchable(fields.join("\n"));
  return words.every((word) => text.includes(word));
}
