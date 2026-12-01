"use client";

/**
 * Step 4: where members can use Bypass. "Keep as is" is preselected (and what
 * "Use recommended" sends). "Only one channel" lists only text channels the
 * bot can see and post in; with none, just "Keep as is" and "Any channel".
 */
import { useState } from "react";
import type { SetupChannel } from "@/lib/quick-setup";
import type { TextChannelChoice } from "../../../../shared/quickSetup";
import { Select } from "../fest/ui";
import { ChoiceCard, RecommendedBadge } from "./ChoiceCard";
import { S, channelLabel, formatValue, type ValueNames } from "./strings";

/** The channel "Only one channel" starts on: one already allowed, else a music or bot channel, else the first. */
function startChannel(channels: SetupChannel[], currentAllowed: string[]): string | null {
  const allowed = channels.find((c) => currentAllowed.includes(c.id));
  const musical = channels.find((c) => /music|bot|dj/i.test(c.name));
  return (allowed ?? musical ?? channels[0])?.id ?? null;
}

export function ChannelStep({
  value,
  channels,
  currentAllowed,
  names,
  onChange,
}: {
  value: TextChannelChoice;
  channels: SetupChannel[];
  currentAllowed: string[];
  names: ValueNames;
  onChange: (choice: TextChannelChoice) => void;
}) {
  const mode = value === "keep" ? "keep" : value === "any" ? "any" : "one";
  const [picked, setPicked] = useState<string | null>(() => (mode === "one" ? value : startChannel(channels, currentAllowed)));

  return (
    <fieldset className="space-y-2.5">
      <legend className="sr-only">{S.channel.group}</legend>
      <ChoiceCard
        name="setup-channel"
        value="keep"
        checked={mode === "keep"}
        onSelect={() => onChange("keep")}
        title={S.channel.keep}
        badge={<RecommendedBadge>{S.preset.recommended}</RecommendedBadge>}
        description={S.channel.keepNow(formatValue("allowedTextChannels", currentAllowed, names))}
      />
      <ChoiceCard
        name="setup-channel"
        value="any"
        checked={mode === "any"}
        onSelect={() => onChange("any")}
        title={S.channel.any}
        description={S.channel.anyHint}
      />
      {channels.length && picked ? (
        <>
          <ChoiceCard
            name="setup-channel"
            value="one"
            checked={mode === "one"}
            onSelect={() => onChange(picked)}
            title={S.channel.one}
            description={S.channel.oneHint}
          />
          {mode === "one" ? (
            <div className="pt-1 sm:pl-12">
              <label htmlFor="setup-channel-pick" className="block text-[14px] font-semibold text-ink">
                {S.channel.oneLabel}
              </label>
              <Select
                id="setup-channel-pick"
                className="mt-1 max-w-sm"
                value={value}
                onChange={(e) => {
                  setPicked(e.target.value);
                  onChange(e.target.value);
                }}
              >
                {channels.map((c) => (
                  <option key={c.id} value={c.id}>
                    {channelLabel(c.name, c.parentName)}
                  </option>
                ))}
              </Select>
            </div>
          ) : null}
        </>
      ) : (
        <p className="pt-1 text-[14px] leading-snug text-ink-2">{S.channel.noChannels}</p>
      )}
    </fieldset>
  );
}
