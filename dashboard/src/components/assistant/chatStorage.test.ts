import { describe, expect, it } from "vitest";
import { answerId, CHAT_TTL_MS, type UiMessage } from "../../lib/assistant/chat-model";
import { accountScope, chatKey, ChatStorage, decodeChat, LOCAL_SCOPE, parseKey, SCOPE_KEY, type LocalChat, type StorageLike } from "./chatStorage";
import { fakeStorage } from "./fakeStorage";

const NOW = 1_800_000_000_000;
const messages: UiMessage[] = [
  { id: "q1", role: "user", text: "hi", at: NOW - 10 },
  { id: answerId("q1"), role: "assistant", text: "hello", at: NOW - 9 },
];
const chat = (id: string, over: Partial<LocalChat> = {}): LocalChat => ({ id, title: "hi", titleAt: 0, createdAt: NOW - 10, updatedAt: NOW - 9, messages, rev: 0, remoteRev: 0, changedAt: NOW, pushedAt: 0, ...over });

describe("ChatStorage", () => {
  it("round-trips a chat under a key of its own", () => {
    const storage = new ChatStorage(fakeStorage());
    expect(storage.write(LOCAL_SCOPE, chat("chat-0001"), NOW)).toBe(true);
    storage.write(LOCAL_SCOPE, chat("chat-0002"), NOW);
    expect(storage.read(LOCAL_SCOPE, "chat-0001", NOW)).toEqual(chat("chat-0001"));
    expect(storage.readAll(LOCAL_SCOPE, NOW).map((c) => c.id)).toEqual(["chat-0001", "chat-0002"]);
  });

  it("never throws when storage is missing, blocked or full", () => {
    const boom = () => {
      throw new Error("blocked");
    };
    const blocked = { getItem: boom, setItem: boom, removeItem: boom, key: boom, get length(): number { return boom(); } } as StorageLike;
    for (const storage of [new ChatStorage(null), new ChatStorage(blocked)]) {
      expect(storage.works()).toBe(false);
      expect(storage.write(LOCAL_SCOPE, chat("chat-0001"), NOW)).toBe(false);
      expect(storage.readAll(LOCAL_SCOPE, NOW)).toEqual([]);
      expect(storage.pendingDeletes(LOCAL_SCOPE)).toEqual([]);
      expect(() => storage.forgetAccounts()).not.toThrow();
    }
    expect(new ChatStorage(fakeStorage({ quota: 50 })).write(LOCAL_SCOPE, chat("chat-0001"), NOW)).toBe(false);
  });

  it("removes damaged entries and chats past their age, and leaves other keys alone", () => {
    const local = fakeStorage();
    const storage = new ChatStorage(local);
    local.setItem(chatKey(LOCAL_SCOPE, "chat-bad1"), "{oops");
    local.setItem(chatKey(LOCAL_SCOPE, "chat-bad2"), JSON.stringify({ id: "chat-bad2", messages: "no" }));
    storage.write(LOCAL_SCOPE, chat("chat-old1", { updatedAt: NOW - CHAT_TTL_MS - 1 }), NOW);
    storage.write(LOCAL_SCOPE, chat("chat-0001"), NOW);
    local.setItem("theme", "x");
    expect(storage.readAll(LOCAL_SCOPE, NOW).map((c) => c.id)).toEqual(["chat-0001"]);
    expect([...local.data.keys()].sort()).toEqual([chatKey(LOCAL_SCOPE, "chat-0001"), "theme"].sort());
  });

  it("keeps scopes apart and forgets accounts without touching the signed-out chats", () => {
    const local = fakeStorage();
    const storage = new ChatStorage(local);
    const a = accountScope("aaaaaaaaaaaaaaaa");
    const b = accountScope("bbbbbbbbbbbbbbbb");
    storage.write(LOCAL_SCOPE, chat("chat-0001"), NOW);
    storage.write(a, chat("chat-000a"), NOW);
    storage.write(b, chat("chat-000b"), NOW);
    storage.setPendingDeletes(a, ["chat-000x"]);
    storage.set(SCOPE_KEY, a);
    storage.forgetAccounts(a);
    expect(storage.readAll(b, NOW)).toEqual([]);
    expect(storage.readAll(a, NOW)).toHaveLength(1);
    storage.forgetAccounts();
    expect([...local.data.keys()]).toEqual([chatKey(LOCAL_SCOPE, "chat-0001")]);
  });

  it("lists the images its chats refer to, in every scope", () => {
    const storage = new ChatStorage(fakeStorage());
    const withImage = (id: string, image: string) => chat(id, { messages: [{ ...messages[0], images: [{ id: image, w: 10, h: 10 }] }, messages[1]] });
    storage.write(LOCAL_SCOPE, withImage("chat-0001", "image-001"), NOW);
    storage.write("a-aaaaaaaaaaaaaaaa", withImage("chat-000a", "image-00a"), NOW);
    storage.write(LOCAL_SCOPE, chat("chat-0002"), NOW);
    expect([...storage.imageIds(NOW)].sort()).toEqual(["image-001", "image-00a"]);
    storage.forgetAccounts();
    storage.delete(LOCAL_SCOPE, "chat-0001");
    expect(storage.imageIds(NOW).size).toBe(0);
    expect(new ChatStorage(null).imageIds(NOW).size).toBe(0);
  });

  it("remembers deletions the account has not confirmed", () => {
    const storage = new ChatStorage(fakeStorage());
    storage.setPendingDeletes("a-1", ["chat-0001", "chat-0002"]);
    expect(storage.pendingDeletes("a-1")).toEqual(["chat-0001", "chat-0002"]);
    storage.setPendingDeletes("a-1", []);
    expect(storage.pendingDeletes("a-1")).toEqual([]);
  });
});

describe("parseKey and decodeChat", () => {
  it("reads only chat keys", () => {
    expect(parseKey(chatKey("a-12", "chat-0001"))).toEqual({ scope: "a-12", id: "chat-0001" });
    for (const other of ["theme", SCOPE_KEY, "bypass_chats_v1:local:$ne", "bypass_chats_v1:chat-0001"]) expect(parseKey(other)).toBeNull();
  });

  it("keeps a chat known only by its title until its messages arrive", () => {
    const stub = decodeChat(JSON.stringify({ id: "chat-0001", title: "From my phone", updatedAt: NOW, messages: [], remoteRev: 3 }), NOW);
    expect(stub).toMatchObject({ title: "From my phone", messages: [], rev: 0, remoteRev: 3 });
    expect(decodeChat(JSON.stringify({ id: "chat-0001", title: "Empty", messages: [] }), NOW)).toBeNull();
  });
});
