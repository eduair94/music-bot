import type { useFormatter } from "next-intl";

type Formatter = ReturnType<typeof useFormatter>;

/**
 * Locale-aware compactCount (lib/public-stats-shape): "25", "2,075", "96.6K" in
 * English; exact below ten thousand, compact above, in the reader's language.
 */
export function compactNumber(format: Formatter, n: number): string {
  return n < 10_000 ? format.number(n) : format.number(n, { notation: "compact", maximumFractionDigits: 1 });
}
