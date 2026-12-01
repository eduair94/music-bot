"use client";

import { ExternalLink } from "lucide-react";
import { useTranslations } from "next-intl";
import { useDashFormat } from "@/lib/dash/useFormat";
import type { InboxItem } from "./useReleases";
import { Cover, useReleaseFormat } from "./parts";

/** Releases Bypass told the user about in the last 90 days. */
export function Inbox({ items }: { items: InboxItem[] }) {
  const t = useTranslations("releases.inbox");
  const { typeLabel, releaseDate } = useReleaseFormat();
  const fmt = useDashFormat();
  return (
    <section aria-labelledby="inbox-heading">
      <h2 id="inbox-heading" className="bill border-b-2 border-ink pb-2 text-[28px]">
        {t("heading")}
      </h2>
      {items.length === 0 ? (
        <p className="py-4 text-[14px] leading-relaxed text-ink-3">
          {t("empty")}
        </p>
      ) : (
        <ul className="divide-y divide-rule-soft">
          {items.map(({ release, createdAt }) => (
            <li key={`${release.id}:${release.kind}`}>
              <a href={release.url} target="_blank" rel="noreferrer" className="group flex items-center gap-3 py-2.5">
                <Cover src={release.cover.medium ?? release.cover.small} alt={release.name} size={48} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold text-ink group-hover:underline">{release.name}</span>
                  <span className="block truncate text-[13px] text-ink-2">
                    {release.artists.map((a) => a.name).join(", ")} · {typeLabel(release, release.kind)}
                    {release.date ? ` · ${releaseDate(release.date)}` : ""}
                  </span>
                </span>
                <span className="shrink-0 text-right text-[12px] text-ink-3">
                  {fmt.ago(createdAt)}
                  <ExternalLink size={12} aria-hidden className="ml-auto mt-1 block" />
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
