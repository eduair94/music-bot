"use client";

export const SECTIONS = [
  { id: "overview", label: "Overview" },
  { id: "growth", label: "Growth" },
  { id: "usage", label: "Usage" },
  { id: "servers", label: "Servers" },
  { id: "activity", label: "Activity" },
  { id: "feedback", label: "Feedback" },
  { id: "premium", label: "Premium & Bots" },
  { id: "logs", label: "Logs" },
  { id: "audit", label: "Audit" }
] as const;

/** Jump links: they wrap instead of scrolling sideways, and pin under the top bar from md up. */
export function SectionNav() {
  return (
    <nav
      aria-label="Admin sections"
      className="z-20 -mx-2 mb-8 bg-coal/90 backdrop-blur px-2 py-2 border-b border-line md:sticky md:top-16"
    >
      <ul className="flex flex-wrap gap-1">
        {SECTIONS.map((s) => (
          <li key={s.id}>
            <a
              href={`#${s.id}`}
              className="block rounded-md px-3 py-2 font-mono text-[11px] uppercase tracking-[0.18em] text-dune hover:text-cream hover:bg-panel-raised"
            >
              {s.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
