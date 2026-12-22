"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MAX_IMAGES_PER_MESSAGE } from "../../lib/assistant/images";
import { newId } from "./chatState";
import { ImageError, prepareImage, type ImageProblem, type NewImage } from "./prepareImage";

export interface Attachment extends NewImage {
  /** `blob:` address of the prepared copy, for the thumbnail. */
  url: string;
}

/** The images waiting in the composer: prepared as they are added, gone once sent or removed. */
export function useAttachments() {
  const [items, setItems] = useState<Attachment[]>([]);
  const [preparing, setPreparing] = useState(0);
  const [problem, setProblem] = useState<ImageProblem | null>(null);
  /** Items plus the ones being prepared, so two quick pastes cannot pass the cap. */
  const taken = useRef(0);
  const urls = useRef(new Set<string>());

  useEffect(() => {
    const all = urls.current;
    return () => all.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  const release = (gone: Attachment[]) => {
    taken.current -= gone.length;
    for (const { url } of gone) {
      URL.revokeObjectURL(url);
      urls.current.delete(url);
    }
  };

  const add = useCallback(async (files: File[]): Promise<number> => {
    const room = Math.max(0, MAX_IMAGES_PER_MESSAGE - taken.current);
    const batch = files.slice(0, room);
    setProblem(files.length > room ? "count" : null);
    taken.current += batch.length;
    setPreparing((n) => n + batch.length);
    let added = 0;
    // One at a time: three phone photos decoded at once can exhaust a phone's memory.
    for (const file of batch) {
      try {
        const image = await prepareImage(file);
        const url = URL.createObjectURL(image.blob);
        urls.current.add(url);
        setItems((all) => [...all, { ...image, id: newId(), url }]);
        added++;
      } catch (error) {
        taken.current--;
        setProblem(error instanceof ImageError ? error.problem : "unreadable");
      } finally {
        setPreparing((n) => n - 1);
      }
    }
    return added;
  }, []);

  const remove = (id: string) => {
    release(items.filter((item) => item.id === id));
    setItems((all) => all.filter((item) => item.id !== id));
    setProblem(null);
  };

  /** Empties the composer; the pictures themselves go on with the message. */
  const clear = () => {
    release(items);
    setItems([]);
    setProblem(null);
  };

  return { items, preparing: preparing > 0, problem, add, remove, clear };
}

/** The files of a paste or a drop; empty when it carried only text. */
export const filesOf = (data: DataTransfer | null): File[] => [...(data?.files ?? [])];
