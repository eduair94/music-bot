/** Four stage bars: the bill's mark (one bar per free bot, in its stage colour). Server-safe. */
export function FestMark({ size = 28 }: { size?: number }) {
  const bars = ["#e8402a", "#2a5bd7", "#f5b700", "#1f9d55"];
  const h = [0.62, 1, 0.78, 0.5];
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" aria-hidden>
      {bars.map((c, i) => (
        <rect key={c} x={2 + i * 6.5} y={26 - 24 * h[i]} width="5" height={24 * h[i]} fill={c} />
      ))}
    </svg>
  );
}
