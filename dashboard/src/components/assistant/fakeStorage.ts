import type { StorageLike } from "./chatStorage";

/** Test only: a `Storage` over a Map, optionally with room for `quota` characters. `onChange` stands in for the browser's `storage` events. */
export function fakeStorage({ quota = Infinity, onChange }: { quota?: number; onChange?: (key: string, value: string | null) => void } = {}): StorageLike & { data: Map<string, string>; quota: number } {
  const data = new Map<string, string>();
  const box = {
    data,
    quota,
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (k: string) => data.get(k) ?? null,
    setItem(k: string, v: string) {
      let used = k.length + v.length;
      for (const [key, value] of data) if (key !== k) used += key.length + value.length;
      if (used > box.quota) throw new Error("QuotaExceededError");
      const same = data.get(k) === v;
      data.set(k, v);
      if (!same) onChange?.(k, v);
    },
    removeItem(k: string) {
      if (data.delete(k)) onChange?.(k, null);
    },
  };
  return box;
}
