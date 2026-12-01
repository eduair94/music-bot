"use client";

/**
 * Step 4: where members can use Bypass. "Keep as is" is preselected (and what
 * "Use recommended" sends). "Only one channel" lists only text channels the
 * bot can see and post in; with none, just "Keep as is" and "Any channel".
 */
import { useState } from "react";
import { useTranslations } from "next-intl";
import type { SetupChannel } from "@/lib/quick-setup";
import type { TextChannelChoice } from "../../../../shared/quickSetup";
import { Select } from "../fest/ui";
import { ChoiceCard, RecommendedBadge } from "./ChoiceCard";
import { channelLabel, formatValue, type ValueNames } from "./strings";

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
  const t = useTranslations("onboarding");
  const mode = value === "keep" ? "keep" : value === "any" ? "any" : "one";
  const [picked, setPicked] = useState<string | null>(() => (mode === "one" ? value : startChannel(channels, currentAllowed)));

  return (
    <fieldset className="space-y-2.5">
      <legend className="sr-only">{t("channel.group")}</legend>
      <ChoiceCard
        name="setup-channel"
        value="keep"
        checked={mode === "keep"}
        onSelect={() => onChange("keep")}
        title={t("channel.keep")}
        badge={<RecommendedBadge>{t("preset.recommended")}</RecommendedBadge>}
        description={t("channel.keepNow", { desc: formatValue("allowedTextChannels", currentAllowed, names, t) })}
      />
      <ChoiceCard
        name="setup-channel"
        value="any"
        checked={mode === "any"}
        onSelect={() => onChange("any")}
        title={t("channel.any")}
        description={t("channel.anyHint")}
      />
      {channels.length && picked ? (
        <>
          <ChoiceCard
            name="setup-channel"
            value="one"
            checked={mode === "one"}
            onSelect={() => onChange(picked)}
            title={t("channel.one")}
            description={t("channel.oneHint")}
          />
          {mode === "one" ? (
            <div className="pt-1 sm:pl-12">
              <label htmlFor="setup-channel-pick" className="block text-[14px] font-semibold text-ink">
                {t("channel.oneLabel")}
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
        <p className="pt-1 text-[14px] leading-snug text-ink-2">{t("channel.noChannels")}</p>
      )}
    </fieldset>
  );
}
