"use client";

import { useToast } from "@/components/fest/Toast";
import { cx } from "@/components/fest/ui";
import { SKIN_BADGES, SKIN_IDS, type SkinId } from "../../../../shared/rewards";
import { Check, Lock } from "lucide-react";
import { useTranslations } from "next-intl";
import Image from "next/image";
import { useState } from "react";

/**
 * The card skins as a rack of posters: press an unlocked one to put it on the
 * listening card, press the one in use to go back to the usual art. Locked
 * ones say which badge brings them.
 */
export function SkinRack({ owned, initial, demo }: { owned: string[]; initial: SkinId | null; demo: boolean }) {
  const t = useTranslations("pass");
  const { push } = useToast();
  const [inUse, setInUse] = useState<SkinId | null>(initial);
  const [busy, setBusy] = useState(false);

  const choose = async (skin: SkinId | null) => {
    if (busy) return;
    const before = inUse;
    setInUse(skin);
    if (demo) return;
    setBusy(true);
    try {
      const res = await fetch("/api/pass/skin", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ skin }),
      });
      if (!res.ok) throw new Error(String(res.status));
      push({ title: t("skins.saved") });
    } catch {
      setInUse(before);
      push({ tone: "error", title: t("skins.failed") });
    } finally {
      setBusy(false);
    }
  };

  return (
    <ul className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-4">
      {SKIN_IDS.map((id) => {
        const unlocked = owned.includes(SKIN_BADGES[id]);
        const on = inUse === id;
        const name = t(`skin.${id}`);
        return (
          <li key={id} className="min-w-0">
            <button
              type="button"
              disabled={!unlocked}
              aria-pressed={on}
              onClick={() => choose(on ? null : id)}
              className="group block w-full text-left enabled:cursor-pointer"
            >
              <span
                className={cx(
                  "relative block overflow-hidden rounded-[4px] outline transition-[outline-width,transform] duration-150 group-enabled:active:scale-[0.98]",
                  on ? "outline-4 outline-ink" : "outline-1 outline-ink/60 group-enabled:group-hover:outline-2 group-enabled:group-hover:outline-ink",
                )}
              >
                <Image
                  src={`/pass/skins/${id}.webp`}
                  alt=""
                  width={600}
                  height={900}
                  unoptimized
                  className={cx("block h-auto w-full", !unlocked && "opacity-25 grayscale")}
                />
                {on || !unlocked ? (
                  <span aria-hidden className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-[4px] bg-ink text-stock">
                    {on ? <Check size={16} /> : <Lock size={15} />}
                  </span>
                ) : null}
              </span>
              <span className="bill mt-3 block break-words text-[24px] leading-none">{name}</span>
              <span className="mt-1.5 block text-[14px] text-ink-2">
                {on ? t("skins.inUse") : unlocked ? t("skins.use") : t(`badge.${SKIN_BADGES[id]}.how`)}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
