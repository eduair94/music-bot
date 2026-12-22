import type { Chat } from "./chat-model";
import type { ChatRepo } from "./chat-service";

interface Row {
  userId: string;
  chat: Chat;
  rev: number;
  deletedAt: number | null;
}

/** Test only: the Mongo repo's behaviour (chat-server.ts) over an array. */
export function memoryChatRepo() {
  const rows: Row[] = [];
  const of = (userId: string) => rows.filter((r) => r.userId === userId);
  const find = (userId: string, id: string) => of(userId).find((r) => r.chat.id === id);
  const kill = (row: Row, now: number) => Object.assign(row, { deletedAt: now, rev: row.rev + 1, chat: { ...row.chat, title: "", titleAt: 0, messages: [], updatedAt: now } });
  const repo: ChatRepo = {
    async list(userId, limit) {
      return of(userId)
        .filter((r) => r.deletedAt === null)
        .sort((a, b) => b.chat.updatedAt - a.chat.updatedAt)
        .slice(0, limit)
        .map(({ chat: { id, title, createdAt, updatedAt }, rev }) => ({ id, title, createdAt, updatedAt, rev }));
    },
    async deletedIds(userId, limit) {
      return of(userId)
        .filter((r) => r.deletedAt !== null)
        .sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0))
        .slice(0, limit)
        .map((r) => r.chat.id);
    },
    async find(userId, id) {
      const row = find(userId, id);
      return row ? { ...structuredClone(row.chat), rev: row.rev, deleted: row.deletedAt !== null } : null;
    },
    async insert(userId, chat) {
      if (find(userId, chat.id)) return false;
      rows.push({ userId, chat: structuredClone(chat), rev: 1, deletedAt: null });
      return true;
    },
    async replace(userId, chat, rev) {
      const row = find(userId, chat.id);
      if (!row || row.deletedAt !== null || row.rev !== rev) return false;
      Object.assign(row, { chat: structuredClone(chat), rev: rev + 1 });
      return true;
    },
    async bury(userId, ids, now) {
      if (ids?.length === 1 && !find(userId, ids[0])) {
        rows.push({ userId, chat: { id: ids[0], title: "", titleAt: 0, createdAt: now, updatedAt: now, messages: [] }, rev: 1, deletedAt: now });
        return;
      }
      for (const row of of(userId)) if (ids ? ids.includes(row.chat.id) : row.deletedAt === null) kill(row, now);
    },
    async pruneDeleted(userId, keep) {
      const old = of(userId)
        .filter((r) => r.deletedAt !== null)
        .sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0))
        .slice(keep);
      for (const row of old) rows.splice(rows.indexOf(row), 1);
    },
  };
  return { repo, rows };
}
