"use client";

/**
 * Step 1: how Bypass should work here. Three presets (the recommended one
 * marked and preselected), plus "Use recommended and finish", which jumps
 * straight to the summary. The wristbands are the same ones the Permissions
 * page uses for "Everyone" (yellow) and "DJs" (blue).
 */
import type { ReactNode } from "react";
import { PRESET_IDS, type PresetId } from "../../../../shared/quickSetup";
import { Button, cx } from "../fest/ui";
import { ChoiceCard, RecommendedBadge } from "./ChoiceCard";
import { PRESET_COPY, S } from "./strings";

const BANDS: Record<PresetId, string[]> = {
  friends: ["/dash/band-yellow.webp"],
  community: ["/dash/band-yellow.webp", "/dash/band-blue.webp"],
  djs: ["/dash/band-blue.webp"],
};

export function PresetStep({
  value,
  recommended,
  onChange,
  onUseRecommended,
  undoSlot,
}: {
  value: PresetId;
  recommended: PresetId;
  onChange: (preset: PresetId) => void;
  onUseRecommended: () => void;
  /** "Undo last setup", shown while the last setup can still be undone. */
  undoSlot?: ReactNode;
}) {
  return (
    <div className="space-y-5">
      {undoSlot}

      <div className="flex flex-col gap-3 rounded-[4px] bg-stock-deep px-4 py-3.5 sm:flex-row sm:items-center sm:gap-6">
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold text-ink">{S.preset.quickTitle}</p>
          <p className="mt-0.5 text-[14px] leading-snug text-ink-2">{S.preset.quickBody(PRESET_COPY[recommended].name)}</p>
        </div>
        <Button variant="ink" onClick={onUseRecommended} className="w-full shrink-0 sm:w-auto">
          {S.preset.quickButton}
        </Button>
      </div>

      <fieldset>
        <legend className="sr-only">{S.preset.group}</legend>
        <div className="grid gap-2.5">
          {PRESET_IDS.map((id) => (
            <ChoiceCard
              key={id}
              name="setup-preset"
              value={id}
              checked={value === id}
              onSelect={() => onChange(id)}
              title={PRESET_COPY[id].name}
              description={PRESET_COPY[id].blurb}
              badge={id === recommended ? <RecommendedBadge>{S.preset.recommended}</RecommendedBadge> : null}
              footnote={id === recommended ? PRESET_COPY[id].recommendedWhy : null}
              media={<Bands srcs={BANDS[id]} />}
            />
          ))}
        </div>
      </fieldset>
    </div>
  );
}

function Bands({ srcs }: { srcs: string[] }) {
  return (
    <span className="flex h-14 w-[88px] items-center justify-end">
      {srcs.map((src, i) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={src} src={src} alt="" width={56} height={56} className={cx("h-14 w-14", i > 0 && "-ml-6")} />
      ))}
    </span>
  );
}
