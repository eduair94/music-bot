"use client";

import { BadgeCheck, Check, Plus, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import type { ArtistSummary } from "../../../../../shared/releases";
import { Button, TextInput } from "../ui";
import { Cover } from "./parts";

/**
 * Search Spotify artists and follow one in a click. Pasting an
 * open.spotify.com artist link works too (/api/releases/search looks it up).
 */
export function ArtistSearch({
  search,
  onPick,
  followedIds,
  actionLabel: actionLabelProp,
  disabled,
  placeholder: placeholderProp,
}: {
  search: (q: string) => Promise<ArtistSummary[]>;
  onPick: (artist: ArtistSummary) => Promise<unknown>;
  followedIds: Set<string>;
  actionLabel?: string;
  disabled?: boolean;
  placeholder?: string;
}) {
  const t = useTranslations("releases.search");
  const actionLabel = actionLabelProp ?? t("follow");
  const placeholder = placeholderProp ?? t("placeholder");
  const id = useId();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ArtistSummary[]>([]);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    const mine = ++seq.current;
    setSearching(true);
    const timer = setTimeout(async () => {
      const found = await search(q).catch(() => []);
      if (mine !== seq.current) return;
      setResults(found);
      setSearching(false);
    }, 300);
    return () => clearTimeout(timer);
  }, [query, search]);

  const pick = async (artist: ArtistSummary) => {
    setBusy(artist.id);
    await onPick(artist);
    setBusy(null);
  };

  const q = query.trim();
  return (
    <div>
      <label htmlFor={id} className="sr-only">
        {placeholder}
      </label>
      <div className="relative">
        <Search size={17} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
        <TextInput
          id={id}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={placeholder}
          disabled={disabled}
          autoComplete="off"
          className="pl-9"
        />
      </div>

      {q.length >= 2 ? (
        <div className="mt-2" aria-live="polite">
          {searching && results.length === 0 ? (
            <p className="py-2 text-[14px] text-ink-3">{t("searching")}</p>
          ) : results.length === 0 ? (
            <p className="py-2 text-[14px] text-ink-3">{t("noMatch", { query: q })}</p>
          ) : (
            <ul className="divide-y divide-rule-soft rounded-[4px] border border-rule bg-paper">
              {results.slice(0, 8).map((artist) => {
                const following = followedIds.has(artist.id);
                return (
                  <li key={artist.id} className="flex items-center gap-3 px-3 py-2">
                    <Cover src={artist.image} alt={artist.name} size={40} round />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1 truncate text-[15px] font-semibold text-ink">
                        {artist.name}
                        {artist.verified ? <BadgeCheck size={15} aria-label={t("verified")} className="shrink-0 text-stage-2" /> : null}
                      </span>
                    </span>
                    <Button
                      size="sm"
                      variant={following ? "ghost" : "ink"}
                      disabled={following || disabled}
                      busy={busy === artist.id}
                      onClick={() => void pick(artist)}
                    >
                      {following ? (
                        <>
                          <Check size={14} /> {t("following")}
                        </>
                      ) : (
                        <>
                          <Plus size={14} /> {actionLabel}
                        </>
                      )}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
