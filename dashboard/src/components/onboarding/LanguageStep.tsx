"use client";

/**
 * Step 3: the language Bypass replies in. The current value is preselected;
 * "auto" (each member's own Discord language) is the recommended one. Never
 * guessed from the server's region or `preferred_locale`.
 */
import { useState } from "react";
import { useTranslations } from "next-intl";
import { LANGUAGES } from "../fest/settings/model";
import { Select } from "../fest/ui";
import { ChoiceCard } from "./ChoiceCard";
import { languageName } from "./strings";

export function LanguageStep({ value, current, onChange }: { value: string; current: string; onChange: (language: string) => void }) {
  const t = useTranslations("onboarding");
  const isAuto = value === "auto";
  // The language a "one language" pick starts on: the chosen one, else the current one, else English.
  const [fixed, setFixed] = useState(() => (value !== "auto" ? value : current !== "auto" ? current : "en"));

  // A stored code outside the list (an old alias) stays selectable, so keeping it never fails.
  const extra = [...new Set([current, fixed])].filter((code) => code !== "auto" && !LANGUAGES.some((l) => l.code === code));
  const label = (code: string) => (code === current ? t("language.current", { label: languageName(code, t) }) : languageName(code, t));
  const tag = <span className="rounded-[3px] border border-ink/25 px-1.5 py-0.5 text-[12px] font-semibold text-ink-2">{t("language.currentTag")}</span>;

  return (
    <fieldset className="space-y-2.5">
      <legend className="sr-only">{t("language.label")}</legend>
      <ChoiceCard
        name="setup-language"
        value="auto"
        checked={isAuto}
        onSelect={() => onChange("auto")}
        title={t("language.auto")}
        description={t("language.autoHint")}
        badge={current === "auto" ? tag : null}
      />
      <ChoiceCard
        name="setup-language"
        value="fixed"
        checked={!isAuto}
        onSelect={() => onChange(fixed)}
        title={t("language.fixed")}
        description={t("language.fixedHint")}
        badge={current !== "auto" ? tag : null}
      />
      {!isAuto ? (
        <div className="pt-1 sm:pl-12">
          <label htmlFor="setup-language-pick" className="block text-[14px] font-semibold text-ink">
            {t("language.label")}
          </label>
          <Select
            id="setup-language-pick"
            className="mt-1 max-w-sm"
            value={value}
            onChange={(e) => {
              setFixed(e.target.value);
              onChange(e.target.value);
            }}
          >
            {extra.map((code) => (
              <option key={code} value={code}>
                {label(code)}
              </option>
            ))}
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {label(l.code)}
              </option>
            ))}
          </Select>
        </div>
      ) : null}
    </fieldset>
  );
}
