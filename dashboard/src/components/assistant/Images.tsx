"use client";

import { ImageOff, Loader2, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { MAX_IMAGES_PER_MESSAGE, type ImageRef } from "../../lib/assistant/images";
import { MAX_SOURCE_MB } from "./prepareImage";
import type { Skin } from "./skin";
import type { useAttachments } from "./useAttachments";

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

export type LoadImage = (id: string) => Promise<Blob | null>;

/** Another tab shows a question before its picture is saved: look again before saying it is not here. */
const LOOK_AGAIN_MS = [600, 2_500];

/** In px; less for an image wider than the conversation. */
const PICTURE_HEIGHT = 160;

/** `undefined` while looking, null when the picture is not in this browser. */
function useImageUrl(id: string, load: LoadImage): string | null | undefined {
  const [url, setUrl] = useState<string | null | undefined>();
  useEffect(() => {
    let gone = false;
    let made: string | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async (attempt: number) => {
      const blob = await load(id);
      if (gone) return;
      if (blob) setUrl((made = URL.createObjectURL(blob)));
      else if (attempt < LOOK_AGAIN_MS.length) timer = setTimeout(() => void look(attempt + 1), LOOK_AGAIN_MS[attempt]);
      else setUrl(null);
    };
    void look(0);
    return () => {
      gone = true;
      clearTimeout(timer);
      if (made) URL.revokeObjectURL(made);
    };
  }, [id, load]);
  return url;
}

/** The images of a question; each opens at full size in a new tab. */
export function MessageImages({ images, load, skin }: { images: ImageRef[]; load: LoadImage; skin: Skin }) {
  return (
    <div className="flex max-w-full flex-wrap justify-end gap-2">
      {images.map((image) => (
        <MessageImage key={image.id} image={image} load={load} skin={skin} />
      ))}
    </div>
  );
}

function MessageImage({ image, load, skin }: { image: ImageRef; load: LoadImage; skin: Skin }) {
  const t = useTranslations("assistant.images");
  const url = useImageUrl(image.id, load);
  if (url === null) {
    return (
      <p className={cx("flex items-center gap-2 px-3 py-2 text-[13px] leading-snug", skin.chip)}>
        <ImageOff aria-hidden className="size-4 shrink-0" />
        {t("missing")}
      </p>
    );
  }
  // Its place is kept from the start, so the conversation does not jump when it appears. A very long screenshot shows its top.
  const width = Math.max(image.w, image.h * 0.5);
  const box = { width: (PICTURE_HEIGHT * width) / image.h, aspectRatio: `${width} / ${image.h}` };
  const frame = cx("block max-w-full overflow-hidden", skin.picture);
  if (!url) return <div aria-hidden style={box} className={frame} />;
  return (
    <a href={url} target="_blank" rel="noopener" style={box} className={frame}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a blob: address, there is nothing to optimise */}
      <img src={url} alt={t("sent")} width={image.w} height={image.h} className="size-full object-cover object-top" />
    </a>
  );
}

/** Over the composer: what will be sent, each with its remove button, and why an image was refused. */
export function AttachmentStrip({ attachments, skin, onRemove }: { attachments: ReturnType<typeof useAttachments>; skin: Skin; onRemove: (id: string) => void }) {
  const t = useTranslations("assistant.images");
  const { items, preparing, problem } = attachments;
  return (
    <>
      {items.length || preparing ? (
        <ul aria-label={t("preview")} className="mb-2.5 flex flex-wrap gap-2.5">
          {items.map((item, i) => (
            <li key={item.id} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element -- a blob: address */}
              <img src={item.url} alt={t("number", { n: i + 1 })} className={cx("size-16 object-cover", skin.picture)} />
              <button
                type="button"
                onClick={() => onRemove(item.id)}
                aria-label={t("remove", { n: i + 1 })}
                title={t("remove", { n: i + 1 })}
                className={cx("absolute -end-2 -top-2 inline-flex size-7 cursor-pointer items-center justify-center transition-colors", skin.primary)}
              >
                <X aria-hidden className="size-3.5" />
              </button>
            </li>
          ))}
          {preparing ? (
            <li role="status" className={cx("flex size-16 items-center justify-center", skin.picture)}>
              <Loader2 aria-hidden className={cx("size-4 motion-safe:animate-spin", skin.chipRunning)} />
              <span className="sr-only">{t("preparing")}</span>
            </li>
          ) : null}
        </ul>
      ) : null}
      {problem ? (
        <p role="alert" className={cx("mb-2 text-[13px] leading-snug", skin.error)}>
          {t(`errors.${problem}`, { max: problem === "size" ? MAX_SOURCE_MB : MAX_IMAGES_PER_MESSAGE })}
        </p>
      ) : null}
    </>
  );
}
