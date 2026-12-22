"use client";

import { Button, IconButton, TextInput } from "@/components/fest/ui";
import { Loader2, Pencil, Trash2 } from "lucide-react";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { MAX_TITLE_CHARS } from "../../lib/assistant/chat-model";
import type { ChatSnapshot, ChatSummary } from "./chatStore";
import type { Skin } from "./skin";

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

/** What is open in the list besides the chats: a name being edited, or a deletion waiting for its answer. */
type Editing = { id: string; what: "rename" | "delete" } | { what: "deleteAll" } | null;

export interface ChatListProps {
  id: string;
  state: Pick<ChatSnapshot, "chats" | "currentId" | "kept" | "syncFailed">;
  skin: Skin;
  className?: string;
  /** False while the list is out of sight; anything half done in it is dropped then. */
  active: boolean;
  onOpen: (id: string) => void;
  /** The last chat was deleted: the list has nothing left to focus. */
  onEmptied: () => void;
  onRename: (id: string, title: string) => void;
  onRemove: (id: string) => void;
  onRemoveAll: () => Promise<boolean>;
}

/**
 * The visitor's chats: open, rename, delete, delete all, and where they are
 * kept. Deleting asks first, in the row, like the dashboard's setlists do.
 */
export function ChatList({ id, state, skin, className, active, onOpen, onEmptied, onRename, onRemove, onRemoveAll }: ChatListProps) {
  const t = useTranslations("assistant.chats");
  const [editing, setEditing] = useState<Editing>(null);
  const [failed, setFailed] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  /** `data-focus` of the control that gets the focus once the list has redrawn. */
  const focusNext = useRef<string | null>(null);

  useEffect(() => {
    if (active) return;
    setEditing(null);
    setFailed(false);
  }, [active]);

  useEffect(() => {
    const target = focusNext.current;
    if (!target) return;
    focusNext.current = null;
    rootRef.current?.querySelector<HTMLElement>(`[data-focus="${target}"]`)?.focus();
  });

  const close = (focus: string) => {
    focusNext.current = focus;
    setEditing(null);
  };

  const remove = (chat: ChatSummary, index: number) => {
    // Focus goes to the chat that takes its place, else to the one before.
    const next = state.chats[index + 1] ?? state.chats[index - 1];
    if (next) close(`open-${next.id}`);
    else setEditing(null);
    onRemove(chat.id);
    if (!next) onEmptied();
  };

  const removeAll = async () => {
    setFailed(false);
    const ok = await onRemoveAll();
    setFailed(!ok);
    if (!ok) return close("all");
    setEditing(null);
    onEmptied();
  };

  /** Esc leaves the row's form, not the whole panel. */
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !editing || e.nativeEvent.isComposing) return;
    e.stopPropagation();
    close(editing.what === "deleteAll" ? "all" : `${editing.what}-${editing.id}`);
  };

  return (
    <div ref={rootRef} id={id} role="navigation" aria-label={t("title")} data-clarity-mask="True" onKeyDown={onKeyDown} className={cx("min-h-0 flex-col", className)}>
      <h3 className="shrink-0 px-4 pb-1 pt-3 text-[15px] font-semibold">{t("title")}</h3>

      {state.chats.length === 0 ? (
        <p className={cx("flex-1 px-4 py-3 text-sm leading-relaxed", skin.muted)}>{t("empty")}</p>
      ) : (
        <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-1">
          {state.chats.map((chat, i) => (
            <li key={chat.id}>
              {editing?.what === "rename" && editing.id === chat.id ? (
                <RenameForm
                  chat={chat}
                  onDone={(title) => {
                    if (title) onRename(chat.id, title);
                    close(`rename-${chat.id}`);
                  }}
                />
              ) : (
                <Row chat={chat} current={chat.id === state.currentId} skin={skin} onOpen={() => onOpen(chat.id)} onEdit={(what) => setEditing({ id: chat.id, what })} />
              )}
              {editing?.what === "delete" && editing.id === chat.id ? (
                <Question text={t("confirmDelete", { title: chat.title })} yes={t("delete")} onYes={() => remove(chat, i)} onNo={() => close(`delete-${chat.id}`)} />
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <div className={cx("shrink-0 space-y-2 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] pt-3 text-[12.5px] leading-snug", skin.composer)}>
        <p className={skin.muted}>{t(`kept.${state.kept}`)}</p>
        {state.syncFailed ? (
          <p role="status" className={skin.error}>
            {t("syncFailed")}
          </p>
        ) : null}
        {editing?.what === "deleteAll" ? (
          <Question text={t("confirmDeleteAll", { count: state.chats.length })} yes={t("deleteAll")} onYes={removeAll} onNo={() => close("all")} />
        ) : state.chats.length > 0 ? (
          <button type="button" data-focus="all" onClick={() => setEditing({ what: "deleteAll" })} className={cx("cursor-pointer py-1", skin.link)}>
            {t("deleteAll")}
          </button>
        ) : null}
        {failed ? (
          <p role="alert" className={skin.error}>
            {t("deleteAllFailed")}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function Row({ chat, current, skin, onOpen, onEdit }: { chat: ChatSummary; current: boolean; skin: Skin; onOpen: () => void; onEdit: (what: "rename" | "delete") => void }) {
  const t = useTranslations("assistant.chats");
  const format = useFormatter();
  const now = useNow({ updateInterval: 60_000 });
  return (
    <div className={cx("flex items-center rounded-[4px]", current ? "bg-stock-deep" : "hover:bg-ink/[0.06]")}>
      <button type="button" data-focus={`open-${chat.id}`} aria-current={current || undefined} onClick={onOpen} className="min-w-0 flex-1 cursor-pointer rounded-[4px] px-2 py-2 text-start">
        <span dir="auto" className={cx("block truncate text-[14px] leading-snug [text-align:match-parent]", current && "font-semibold")}>
          {chat.title}
        </span>
        <span className={cx("mt-0.5 flex items-center gap-1.5 text-[12px] leading-snug", skin.faint)}>
          {chat.answering ? (
            <>
              <Loader2 aria-hidden className="size-3 shrink-0 motion-safe:animate-spin" />
              {t("answering")}
            </>
          ) : (
            // A chat from this minute (or a device whose clock runs ahead) is "now", never "in 3 seconds".
            <time dateTime={new Date(chat.updatedAt).toISOString()}>{format.relativeTime(Math.min(chat.updatedAt, now.getTime()), now)}</time>
          )}
        </span>
      </button>
      <IconButton label={t("rename", { title: chat.title })} data-focus={`rename-${chat.id}`} onClick={() => onEdit("rename")}>
        <Pencil size={15} />
      </IconButton>
      <IconButton label={t("deleteOne", { title: chat.title })} data-focus={`delete-${chat.id}`} onClick={() => onEdit("delete")}>
        <Trash2 size={15} />
      </IconButton>
    </div>
  );
}

function RenameForm({ chat, onDone }: { chat: ChatSummary; onDone: (title: string | null) => void }) {
  const t = useTranslations("assistant.chats");
  const [title, setTitle] = useState(chat.title);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onDone(title);
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2 px-2 py-2">
      <TextInput
        autoFocus
        dir="auto"
        aria-label={t("nameLabel")}
        value={title}
        maxLength={MAX_TITLE_CHARS}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setTitle(e.target.value)}
        className="min-w-0 basis-full"
      />
      <Button type="submit" variant="ink" size="sm" disabled={!title.trim()}>
        {t("save")}
      </Button>
      <Button type="button" variant="ghost" size="sm" onClick={() => onDone(null)}>
        {t("cancel")}
      </Button>
    </form>
  );
}

/** "Delete this?" in place, with the safe answer focused. */
function Question({ text, yes, onYes, onNo }: { text: string; yes: string; onYes: () => void | Promise<void>; onNo: () => void }) {
  const t = useTranslations("assistant.chats");
  const [busy, setBusy] = useState(false);
  return (
    <div role="group" aria-label={text} className="my-1 rounded-[4px] border border-now bg-paper px-3 py-2.5">
      <p className="text-[13.5px] leading-snug text-ink [overflow-wrap:anywhere]">{text}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button
          type="button"
          variant="danger"
          size="sm"
          busy={busy}
          onClick={() => {
            setBusy(true);
            void onYes();
          }}
        >
          {yes}
        </Button>
        <Button type="button" variant="ghost" size="sm" autoFocus onClick={onNo}>
          {t("keep")}
        </Button>
      </div>
    </div>
  );
}
