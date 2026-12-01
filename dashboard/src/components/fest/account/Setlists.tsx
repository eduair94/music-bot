"use client";

/**
 * Collections as setlists: each saved playlist is a sheet on the bill with
 * its songs in running order. Same API calls and behaviour as before
 * (hooks/useCollections): create, edit, make public (share code), delete,
 * remove songs. Edits happen in place; nothing opens a modal.
 */
import { ChevronRight, Globe, Link2, Lock, Music2, Pencil, Plus, RotateCw, Trash2, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";
import { useCollections, type Collection, type CollectionTrack } from "@/hooks/useCollections";
import { useToast } from "../Toast";
import { Button, cx, IconButton, Switch, TextInput } from "../ui";
import { useDemoCollections } from "./demoCollections";
import { PageHead } from "./PageHead";

type Api = Pick<
  ReturnType<typeof useCollections>,
  "collections" | "loading" | "error" | "refresh" | "createCollection" | "updateCollection" | "deleteCollection" | "removeTracks"
>;

export function CollectionsScreen({ demo }: { demo: boolean }) {
  return demo ? <DemoSetlists /> : <LiveSetlists />;
}

function LiveSetlists() {
  return <SetlistsView api={useCollections()} />;
}

function DemoSetlists() {
  return <SetlistsView api={useDemoCollections()} />;
}

function fmtSecs(seconds: number): string {
  if (!seconds || Number.isNaN(seconds)) return "0:00";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

/** Total running time as whole hours and minutes, for account.collections.length.*. */
function totalLength(tracks: CollectionTrack[]): { hours: number; minutes: number } {
  const total = tracks.reduce((acc, t) => acc + (t.duration || 0), 0);
  return { hours: Math.floor(total / 3600), minutes: Math.floor((total % 3600) / 60) };
}

const cmd = (chunks: React.ReactNode) => <code className="[font-family:inherit] font-semibold text-ink">{chunks}</code>;

interface FormValues {
  name: string;
  description?: string;
  isPublic: boolean;
}

function SetlistsView({ api }: { api: Api }) {
  const { collections, loading, error, refresh, createCollection, updateCollection, deleteCollection, removeTracks } = api;
  const t = useTranslations("account.collections");
  const toast = useToast();
  const fmtTotal = (tracks: CollectionTrack[]) => {
    const { hours, minutes } = totalLength(tracks);
    return hours > 0 ? t("length.hoursMinutes", { hours, minutes }) : t("length.minutes", { minutes });
  };
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [fresh, setFresh] = useState<string | null>(null);
  const acted = useRef(false);

  const loadFailed = Boolean(error) && !loading && collections.length === 0 && !acted.current;
  const songs = collections.reduce((n, c) => n + c.tracks.length, 0);

  const toggle = (id: string) =>
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const create = async (v: FormValues) => {
    acted.current = true;
    const c = await createCollection(v.name, v.description, v.isPublic);
    if (!c) {
      toast.push({ tone: "error", title: t("toast.createFailed"), detail: t("toast.createFailedDetail") });
      return false;
    }
    setCreating(false);
    setFresh(c._id);
    setOpen((s) => new Set(s).add(c._id));
    toast.push({ title: t("toast.created", { name: c.name }), detail: t("toast.createdDetail") });
    return true;
  };

  const save = async (c: Collection, v: FormValues) => {
    acted.current = true;
    const ok = await updateCollection(c._id, { name: v.name, description: v.description, isPublic: v.isPublic });
    if (!ok) {
      toast.push({ tone: "error", title: t("toast.saveFailed"), detail: t("toast.saveFailedDetail") });
      return false;
    }
    setEditing(null);
    toast.push({ title: t("toast.updated") });
    return true;
  };

  const remove = async (c: Collection) => {
    acted.current = true;
    setDeleting(true);
    const ok = await deleteCollection(c._id);
    setDeleting(false);
    if (!ok) {
      toast.push({ tone: "error", title: t("toast.deleteFailed", { name: c.name }), detail: t("toast.deleteFailedDetail") });
      return;
    }
    setConfirming(null);
    toast.push({ title: t("toast.deleted", { name: c.name }) });
  };

  const dropTrack = async (c: Collection, index: number) => {
    acted.current = true;
    const title = c.tracks[index]?.title ?? t("toast.thatSong");
    const ok = await removeTracks(c._id, [index]);
    if (!ok) toast.push({ tone: "error", title: t("toast.removeFailed", { title }), detail: t("toast.removeFailedDetail") });
  };

  const copyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      toast.push({ title: t("toast.copied"), detail: t("toast.copiedDetail", { code }) });
    } catch {
      toast.push({ tone: "error", title: t("toast.copyFailed"), detail: t("toast.copyFailedDetail", { code }) });
    }
  };

  const status = loading ? (
    t("status.loading")
  ) : loadFailed ? (
    t("status.failed")
  ) : (
    <>{t.rich("status.summary", { setlists: collections.length, songs, cmd })}</>
  );

  return (
    <>
      <PageHead
        title={t("title")}
        status={status}
        actions={
          <Button
            variant="ink"
            size="sm"
            disabled={loading || creating}
            onClick={() => {
              setCreating(true);
              setEditing(null);
            }}
          >
            <Plus size={14} /> {t("newSetlist")}
          </Button>
        }
      />

      <div className="px-4 pb-24 pt-6 sm:px-6">
        <div className="max-w-5xl">
          {creating ? <SetlistForm submitLabel={t("createSetlist")} onSubmit={create} onCancel={() => setCreating(false)} /> : null}

          {loading ? (
            <div aria-busy="true" aria-label={t("loadingLabel")}>
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex items-center gap-3 border-t-2 border-ink/15 py-4">
                  <div className="h-7 w-56 animate-pulse rounded-[3px] bg-ink/10" style={{ animationDelay: `${i * 120}ms` }} />
                  <div className="h-4 w-24 animate-pulse rounded-[3px] bg-ink/[0.07]" style={{ animationDelay: `${i * 120}ms` }} />
                </div>
              ))}
            </div>
          ) : loadFailed ? (
            <section className="py-6">
              <h2 className="bill text-[40px]">{t("loadError.title")}</h2>
              <p className="mt-3 max-w-[60ch] text-[15px] leading-relaxed text-ink-2">{t("loadError.body", { error: error ?? "" })}</p>
              <Button variant="ink" className="mt-5" onClick={() => void refresh()}>
                <RotateCw size={16} /> {t("loadError.retry")}
              </Button>
            </section>
          ) : collections.length === 0 && !creating ? (
            <section className="grid items-center gap-6 py-6 sm:grid-cols-[15rem_minmax(0,1fr)] sm:gap-10">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/dash/setlist.webp" alt="" width={640} height={640} className="w-44 -rotate-2 sm:w-full" />
              <div>
                <h2 className="bill text-[40px]">{t("empty.title")}</h2>
                <p className="mt-3 max-w-[58ch] text-[15px] leading-relaxed text-ink-2">{t.rich("empty.body", { cmd })}</p>
                <Button variant="ink" className="mt-5" onClick={() => setCreating(true)}>
                  <Plus size={16} /> {t("newSetlist")}
                </Button>
              </div>
            </section>
          ) : (
            <ul className="border-b border-rule">
              {collections.map((c) => (
                <li key={c._id} className={cx("border-t-2 border-ink", c._id === fresh && "print-pull")}>
                  <div className="flex items-center gap-2 py-2">
                    <button
                      type="button"
                      onClick={() => toggle(c._id)}
                      aria-expanded={open.has(c._id)}
                      aria-controls={`set-${c._id}`}
                      className="group flex min-w-0 flex-1 items-center gap-3 rounded-[4px] py-2 pr-2 text-left"
                    >
                      <ChevronRight
                        size={20}
                        aria-hidden
                        className={cx("shrink-0 transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]", open.has(c._id) && "rotate-90")}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="bill block truncate text-[30px] leading-[0.95] decoration-2 underline-offset-4 group-hover:underline">
                          {c.name}
                        </span>
                        <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px] font-semibold text-ink-2">
                          <span className="clock text-[15px]">
                            {t("sheet.songsAndLength", { count: c.tracks.length, length: fmtTotal(c.tracks) })}
                          </span>
                          <span className="flex items-center gap-1">
                            {c.isPublic ? <Globe size={13} aria-hidden /> : <Lock size={13} aria-hidden />}
                            {c.isPublic ? t("sheet.public") : t("sheet.private")}
                          </span>
                        </span>
                      </span>
                    </button>
                    <div className="flex shrink-0 items-center gap-0.5">
                      {c.shareCode ? (
                        <IconButton label={t("sheet.copyCode")} className="hover:bg-ink/[0.07]" onClick={() => void copyCode(c.shareCode!)}>
                          <Link2 size={17} />
                        </IconButton>
                      ) : null}
                      <IconButton
                        label={t("sheet.edit", { name: c.name })}
                        className="hover:bg-ink/[0.07]"
                        aria-pressed={editing === c._id}
                        onClick={() => {
                          setEditing(editing === c._id ? null : c._id);
                          setConfirming(null);
                          setCreating(false);
                        }}
                      >
                        <Pencil size={16} />
                      </IconButton>
                      <IconButton
                        label={t("sheet.delete", { name: c.name })}
                        className="hover:bg-now hover:text-white"
                        onClick={() => {
                          setConfirming(c._id);
                          setEditing(null);
                        }}
                      >
                        <Trash2 size={16} />
                      </IconButton>
                    </div>
                  </div>

                  {confirming === c._id ? (
                    <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[4px] border border-now bg-paper px-3.5 py-2.5">
                      <p className="min-w-0 flex-1 text-[14px] text-ink">
                        {t.rich("sheet.confirmDelete", { name: c.name, count: c.tracks.length, b: (chunks) => <strong>{chunks}</strong> })}
                      </p>
                      <div className="flex gap-2">
                        <Button variant="danger" size="sm" busy={deleting} onClick={() => void remove(c)}>
                          {t("sheet.deleteSetlist")}
                        </Button>
                        <Button variant="ghost" size="sm" autoFocus onClick={() => setConfirming(null)}>
                          {t("sheet.keep")}
                        </Button>
                      </div>
                    </div>
                  ) : null}

                  {editing === c._id ? (
                    <SetlistForm initial={c} submitLabel={t("saveChanges")} onSubmit={(v) => save(c, v)} onCancel={() => setEditing(null)} />
                  ) : null}

                  {open.has(c._id) ? (
                    <div id={`set-${c._id}`} className="pb-5 pl-8">
                      {c.description || c.shareCode ? (
                        <div className="mb-3 space-y-1 text-[14px] text-ink-2">
                          {c.description ? <p className="max-w-[65ch]">{c.description}</p> : null}
                          {c.shareCode ? (
                            <p>
                              {t.rich("sheet.shareCode", {
                                code: c.shareCode,
                                share: (chunks) => <span className="clock text-[15px] text-ink">{chunks}</span>,
                                cmd,
                              })}
                            </p>
                          ) : null}
                        </div>
                      ) : null}
                      {c.tracks.length === 0 ? (
                        <p className="rounded-[4px] border-[1.5px] border-dashed border-ink/35 px-4 py-3 text-[14px] text-ink-2">
                          {t.rich("sheet.noSongs", { cmd })}
                        </p>
                      ) : (
                        <ol className="border-t border-rule" aria-label={t("sheet.songsIn", { name: c.name })}>
                          {c.tracks.map((track, i) => (
                            <TrackRow key={`${track.url}-${i}`} track={track} position={i + 1} onRemove={() => dropTrack(c, i)} />
                          ))}
                        </ol>
                      )}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </>
  );
}

function TrackRow({ track, position, onRemove }: { track: CollectionTrack; position: number; onRemove: () => Promise<void> }) {
  const t = useTranslations("account.collections");
  const [busy, setBusy] = useState(false);
  return (
    <li className={cx("flex items-center gap-3 border-b border-rule py-2 transition-opacity", busy && "opacity-40")}>
      <span className="clock w-7 shrink-0 text-right text-[15px] text-ink-3">{position}</span>
      {track.thumbnail ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={track.thumbnail} alt="" width={40} height={40} className="h-10 w-10 shrink-0 rounded-[3px] object-cover" />
      ) : (
        <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[3px] bg-ink/[0.06] text-ink-3">
          <Music2 size={16} />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold">{track.title}</span>
        <span className="block truncate text-[13px] text-ink-2">{track.author}</span>
      </span>
      <span className="clock shrink-0 text-[15px] text-ink-2">{fmtSecs(track.duration)}</span>
      <IconButton
        label={t("sheet.remove", { title: track.title })}
        size={32}
        disabled={busy}
        className="hover:bg-ink/[0.07]"
        onClick={async () => {
          setBusy(true);
          await onRemove();
          setBusy(false);
        }}
      >
        <X size={16} />
      </IconButton>
    </li>
  );
}

function SetlistForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial?: Collection;
  submitLabel: string;
  onSubmit: (v: FormValues) => Promise<boolean>;
  onCancel: () => void;
}) {
  const t = useTranslations("account.collections.form");
  const id = useId();
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [isPublic, setIsPublic] = useState(initial?.isPublic ?? false);
  const [busy, setBusy] = useState(false);

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim() || busy) return;
        setBusy(true);
        await onSubmit({ name: name.trim(), description: description.trim() || undefined, isPublic });
        setBusy(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel();
      }}
      aria-label={initial ? t("editLabel", { name: initial.name }) : t("newLabel")}
      className="mb-5 grid gap-4 rounded-[4px] border-2 border-ink bg-paper p-4 sm:p-5"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="min-w-0">
          <label htmlFor={`${id}-name`} className="mb-1.5 block text-[14px] font-semibold">
            {t("name")}
          </label>
          <TextInput id={`${id}-name`} autoFocus required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("namePlaceholder")} />
        </div>
        <div className="min-w-0">
          <label htmlFor={`${id}-desc`} className="mb-1.5 block text-[14px] font-semibold">
            {t.rich("description", { optional: (chunks) => <span className="font-normal text-ink-3">{chunks}</span> })}
          </label>
          <TextInput id={`${id}-desc`} maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
      </div>
      <div className="flex items-center justify-between gap-4 border-t border-rule pt-4">
        <div className="min-w-0">
          <p className="text-[14px] font-semibold">{t("public")}</p>
          <p className="text-[13px] leading-snug text-ink-3">
            {t.rich("publicHint", { cmd: (chunks) => <code className="[font-family:inherit] font-semibold">{chunks}</code> })}
          </p>
        </div>
        <Switch checked={isPublic} onChange={setIsPublic} label={t("publicSwitch")} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="ink" busy={busy} disabled={!name.trim()}>
          {submitLabel}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}
