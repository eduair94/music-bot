/**
 * The widget's two looks, as class strings. Public pages use the landing's
 * studio-console tokens (coal and panel surfaces, amber only on actions and
 * live signals); dashboard pages use the fest bill (paper, ink, NOW red only
 * for refusals), with the panel wrapped in `.fest`. See DESIGN.md and the
 * landing rules in globals.css. Data only.
 */

export type SkinName = "studio" | "fest";

export interface Skin {
  /** Panel surface and text. */
  frame: string;
  /** Edge, corners and shadow of the floating card (≥ md; a phone sheet is edge to edge). */
  floating: string;
  /** Edge and corners on the /assistant page. */
  page: string;
  header: string;
  title: string;
  /** Corner radius of buttons that carry their own colours (the Discord sign-in button). */
  radius: string;
  iconButton: string;
  textButton: string;
  muted: string;
  faint: string;
  link: string;
  userMessage: string;
  answer: string;
  chip: string;
  chipRunning: string;
  chipOk: string;
  chipError: string;
  suggestion: string;
  card: string;
  primary: string;
  secondary: string;
  field: string;
  composer: string;
  error: string;
  countdown: string;
}

const studio: Skin = {
  frame: "bg-panel text-cream font-sans",
  floating: "md:rounded-xl md:border md:border-line-bright md:shadow-[0_24px_64px_-24px_rgb(0_0_0/0.85)]",
  page: "rounded-xl border border-line",
  header: "border-b border-line",
  title: "font-display text-[17px] font-semibold tracking-tight",
  radius: "rounded-lg",
  iconButton: "rounded-lg text-dune hover:bg-cream/[0.06] hover:text-cream",
  textButton: "rounded-lg text-[13px] font-medium text-dune hover:bg-cream/[0.06] hover:text-cream disabled:pointer-events-none disabled:opacity-40",
  muted: "text-dune",
  faint: "text-dust",
  link: "text-amber underline underline-offset-2 hover:text-amber-hot",
  userMessage: "rounded-lg border border-line bg-panel-raised text-cream",
  answer: "text-cream/90 [&_a]:text-amber [&_a:hover]:text-amber-hot",
  chip: "rounded-md border border-line-bright bg-coal/50 text-dune",
  chipRunning: "text-amber",
  chipOk: "text-signal",
  chipError: "text-clip",
  suggestion: "rounded-full border border-line-strong text-cream/90 hover:border-amber/60 hover:text-cream",
  card: "rounded-lg border border-line-strong bg-panel-raised",
  primary: "rounded-lg bg-amber font-semibold text-coal hover:bg-amber-hot disabled:bg-panel-raised disabled:text-dust",
  secondary: "rounded-lg border border-line-strong text-cream hover:border-cream/50 disabled:opacity-50",
  field: "rounded-lg border border-line-strong bg-coal text-cream caret-amber placeholder:text-dust",
  composer: "border-t border-line",
  error: "text-clip",
  countdown: "font-mono tabular-nums",
};

const fest: Skin = {
  frame: "bg-paper text-ink font-ui",
  floating: "md:rounded-[4px] md:border-2 md:border-ink md:shadow-[0_18px_44px_-18px_rgb(21_21_21/0.5)]",
  page: "rounded-[4px] border-2 border-ink",
  header: "border-b-2 border-ink",
  title: "bill text-[24px]",
  radius: "rounded-[4px]",
  iconButton: "rounded-[4px] text-ink-3 hover:bg-ink/[0.06] hover:text-ink",
  textButton: "rounded-[4px] text-[13px] font-semibold text-ink hover:bg-ink/[0.06] disabled:pointer-events-none disabled:opacity-40",
  muted: "text-ink-2",
  faint: "text-ink-3",
  link: "font-semibold text-ink underline decoration-ink/40 underline-offset-2 hover:decoration-ink",
  userMessage: "rounded-[4px] bg-stock-deep text-ink",
  answer: "text-ink [&_a]:font-semibold [&_a]:decoration-ink/40 [&_a:hover]:decoration-ink",
  chip: "rounded-[3px] border border-ink/25 bg-stock text-ink-2",
  chipRunning: "text-ink-3",
  chipOk: "text-ink",
  chipError: "text-now",
  suggestion: "rounded-[4px] border border-ink/30 bg-paper text-ink hover:bg-ink hover:text-stock",
  card: "rounded-[4px] border border-ink bg-stock",
  primary: "rounded-[4px] bg-ink font-semibold text-stock hover:bg-ink-2 disabled:bg-ink/10 disabled:text-ink-3",
  secondary: "rounded-[4px] border border-ink text-ink hover:bg-ink hover:text-stock disabled:opacity-50",
  field: "rounded-[4px] border border-ink/30 bg-paper text-ink placeholder:text-ink-3 focus:border-ink",
  composer: "border-t border-rule",
  error: "text-now",
  countdown: "clock",
};

export const SKINS: Record<SkinName, Skin> = { studio, fest };
