/**
 * Section header shared by the marketing sections: a 2px ink rule, the title in
 * the bill's condensed caps, the lede beside it. On large screens the title
 * takes the first eight grid columns and the lede the last four, bottom-aligned:
 * the lede starts on column 9, the line where three-up content below begins its
 * third column.
 */

interface SectionHeaderProps {
  id: string;
  title: React.ReactNode;
  lede: React.ReactNode;
  as?: "h1" | "h2";
}

export default function SectionHeader({ id, title, lede, as: Heading = "h2" }: SectionHeaderProps) {
  return (
    <div className="mb-10 grid gap-x-8 gap-y-4 border-t-2 border-ink pt-6 lg:mb-14 lg:grid-cols-12 lg:items-end">
      <Heading id={id} className="bill ink-print text-balance text-[clamp(2.5rem,5.2vw,4.5rem)] lg:col-span-8">
        {title}
      </Heading>
      <p className="max-w-[34rem] text-lg leading-relaxed text-ink-2 text-pretty lg:col-span-4 lg:col-start-9">{lede}</p>
    </div>
  );
}
