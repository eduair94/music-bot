import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatRoutes } from "../../lib/assistant/chat-http";
import { MAX_CHATS } from "../../lib/assistant/chat-model";
import { memoryChatRepo } from "../../lib/assistant/memory-chat-repo";
import { encodeEvent, type AssistantEvent } from "../../lib/assistant/sse";
import { parseChatRequest } from "../../lib/assistant/validate";
import { chatKey, LOCAL_SCOPE, SCOPE_KEY } from "./chatStorage";
import { ChatStore, IDLE_TIMEOUT_MS, TURN_TIMEOUT_MS } from "./chatStore";
import { fakeStorage } from "./fakeStorage";
import { LEGACY_KEY } from "./history";
import type { ImageBox } from "./imageBox";
import type { NewImage } from "./prepareImage";

const START = 1_800_000_000_000;
const ALICE = { discordId: "100000000000000001", code: "aaaaaaaaaaaaaaaa" };
const BOB = { discordId: "200000000000000002", code: "bbbbbbbbbbbbbbbb" };
const COPY = { done: "Done.", failed: "Failed.", network: "No network." };

type Reply = (body: { messages: { role: string; content: string; images?: string[] }[] }, signal: AbortSignal) => Response | Promise<Response>;

const stream = (...events: AssistantEvent[]) => new Response(events.map(encodeEvent).join(""), { status: 200 });
const says = (text: string) => stream({ type: "text", delta: text }, { type: "done" } as AssistantEvent);

/** An answer the test writes piece by piece; `cut` drops the connection. Aborting it fails the read, as in a browser. */
function slow(signal: AbortSignal) {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) });
  signal.addEventListener("abort", () => {
    try {
      controller.error(new DOMException("Aborted", "AbortError"));
    } catch {
      // Already closed.
    }
  });
  const encoder = new TextEncoder();
  return { response: new Response(body, { status: 200 }), write: (e: AssistantEvent) => controller.enqueue(encoder.encode(encodeEvent(e))), cut: () => controller.close() };
}

/** The site: one chat endpoint, one confirm endpoint, and the real account routes over an in-memory database. */
function site() {
  const db = memoryChatRepo();
  const server = { user: null as string | null, down: false, reply: (() => says("ok")) as Reply, confirm: (() => Response.json({ ok: true, message: "Cleared." })) as (signal: AbortSignal) => Response | Promise<Response> };
  const api = chatRoutes({ repo: db.repo, userId: async () => server.user, now: () => Date.now() });
  const calls: { method: string; url: string; body: string }[] = [];
  const fetch = async (input: unknown, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    const body = String(init.body ?? "");
    calls.push({ method, url, body });
    const signal = init.signal ?? new AbortController().signal;
    if (server.down) throw new TypeError("Failed to fetch");
    if (url === "/api/assistant/chat") {
      const parsed = JSON.parse(body);
      expect(parseChatRequest(parsed).ok).toBe(true);
      return server.reply(parsed, signal);
    }
    if (url === "/api/assistant/confirm") return server.confirm(signal);
    const request = new Request(`https://site.test${url}`, { method, headers: { "sec-fetch-site": "same-origin" }, ...(init.body ? { body } : {}) });
    const id = url.split("/")[4];
    const params = { params: Promise.resolve({ chatId: id ?? "" }) };
    if (!id) return method === "DELETE" ? api.clear(request) : api.list(request);
    return method === "PUT" ? api.save(request, params) : method === "DELETE" ? api.remove(request, params) : api.read(request, params);
  };
  const actions = () => calls.filter((c) => c.url === "/api/assistant/chat" || c.url === "/api/assistant/confirm");
  return { db, server, calls, actions, fetch: fetch as typeof globalThis.fetch };
}

/** A browser's picture box; `full` refuses new ones, as a browser without room does. */
function fakeImages() {
  const kept = new Map<string, Blob>();
  const box: ImageBox & { full: boolean; kept: typeof kept } = {
    kept,
    full: false,
    async put(id, blob) {
      if (box.full) return false;
      kept.set(id, blob);
      return true;
    },
    get: async (id) => kept.get(id) ?? null,
    async keepOnly(wanted) {
      for (const id of [...kept.keys()]) if (!wanted().has(id)) kept.delete(id);
    },
  };
  return box;
}

/** Ids are unique across browsers, as random ones are. */
let ids = 0;

/** A browser: localStorage shared by its tabs, which hear each other's changes, and locks shared the same way. */
function browser(web = site(), quota?: number) {
  const tabs: { store: ChatStore; session: ReturnType<typeof fakeStorage> }[] = [];
  let writing: ChatStore | null = null;
  const local = fakeStorage({ quota, onChange: (k, v) => tabs.forEach((t) => t.store !== writing && t.store.onStorage(k, v)) });
  const locks = new Set<string>();
  const images = fakeImages();
  const tab = (session = fakeStorage()) => {
    // Changes are announced to the other tabs only: every write goes through a view that knows who is writing.
    const self: { store: ChatStore | null } = { store: null };
    const as = <A extends unknown[], R>(fn: (...args: A) => R) => (...args: A): R => {
      const before = writing;
      writing = self.store;
      try {
        return fn(...args);
      } finally {
        writing = before;
      }
    };
    const view = { getItem: local.getItem, key: local.key, setItem: as(local.setItem), removeItem: as(local.removeItem), get length() { return local.length; } };
    const store = new ChatStore({
      local: view,
      session,
      images,
      origin: "https://site.test",
      fetch: web.fetch,
      now: () => Date.now(),
      newId: () => `id-${String(++ids).padStart(8, "0")}`,
      async withLock(name, work) {
        if (locks.has(name)) return false;
        locks.add(name);
        try {
          await work();
        } finally {
          locks.delete(name);
        }
        return true;
      },
    });
    self.store = store;
    tabs.push({ store, session });
    return store;
  };
  /** Reload: the page's memory is gone, its sessionStorage and the browser's localStorage are not. */
  const reload = (store: ChatStore) => {
    const i = tabs.findIndex((t) => t.store === store);
    const [{ session }] = tabs.splice(i, 1);
    locks.clear();
    return tab(session);
  };
  return { web, local, images, tab, reload };
}

const settle = async (ms = 0) => {
  for (let i = 0; i < 30; i++) await vi.advanceTimersByTimeAsync(0);
  if (ms) await vi.advanceTimersByTimeAsync(ms);
  for (let i = 0; i < 30; i++) await vi.advanceTimersByTimeAsync(0);
};
const ask = async (store: ChatStore, text: string) => {
  store.send(text);
  await settle(10);
};
const texts = (store: ChatStore) => store.getSnapshot().messages.map((m) => m.text);
const titles = (store: ChatStore) => store.getSnapshot().chats.map((c) => c.title);

beforeEach(() => {
  vi.useFakeTimers({ now: START });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a chat in the browser", () => {
  it("comes back whole after a reload and goes on: the model gets the earlier turns", async () => {
    const b = browser();
    const one = b.tab();
    b.web.server.reply = () =>
      stream(
        { type: "tool_call", id: "t1", name: "player", label: "Skipping" },
        { type: "tool_result", id: "t1", ok: true, summary: "Skipped." },
        { type: "text", delta: "Skipped **it**." },
        { type: "done" } as AssistantEvent,
      );
    await ask(one, "skip this song");
    const before = one.getSnapshot();

    const two = b.reload(one);
    expect(two.getSnapshot().messages).toEqual(before.messages.map((m) => ({ ...m, cut: undefined })));
    expect(two.getSnapshot().messages[1].tools?.[0]).toMatchObject({ state: "ok", summary: "Skipped." });

    b.web.server.reply = () => says("and more");
    await ask(two, "and now?");
    const sent = JSON.parse(b.web.actions().at(-1)!.body).messages.map((m: { content: string }) => m.content);
    expect(sent).toEqual(["skip this song", "Skipped **it**.", "and now?"]);
  });

  it("opens the chat the browser was on last in a new tab", async () => {
    const b = browser();
    await ask(b.tab(), "first");
    expect(texts(b.tab())).toEqual(["first", "ok"]);
  });

  it("keeps several: a new one never touches the one before, and an empty one is not saved", async () => {
    const b = browser();
    const store = b.tab();
    await ask(store, "about volume");
    store.newChat();
    expect(store.getSnapshot().messages).toEqual([]);
    expect(titles(store)).toEqual(["about volume"]);
    store.newChat();
    await settle(1000);
    await ask(store, "about premium");
    expect(titles(store)).toEqual(["about premium", "about volume"]);
    store.open(store.getSnapshot().chats[1].id);
    expect(texts(store)).toEqual(["about volume", "ok"]);
    expect(titles(b.reload(store))).toEqual(["about premium", "about volume"]);
  });

  it("renames and deletes, and a deleted chat stays deleted", async () => {
    const b = browser();
    const store = b.tab();
    await ask(store, "one");
    store.newChat();
    await ask(store, "two");
    const [two, one] = store.getSnapshot().chats;
    store.rename(one.id, "  My   songs ");
    store.rename(two.id, "   ");
    expect(titles(store)).toEqual(["two", "My songs"]);
    store.remove(two.id);
    expect(store.getSnapshot().messages).toEqual([]);
    const again = b.reload(store);
    expect(titles(again)).toEqual(["My songs"]);
    expect(await again.removeAll()).toBe(true);
    expect(titles(b.reload(again))).toEqual([]);
  });

  it("adopts the single conversation an older version kept", () => {
    const b = browser();
    const session = fakeStorage();
    session.setItem(LEGACY_KEY, JSON.stringify([{ id: "u1", role: "user", text: "old question" }, { id: "x", role: "assistant", text: "old answer" }]));
    const store = b.tab(session);
    expect(texts(store)).toEqual(["old question", "old answer"]);
    expect(titles(b.reload(store))).toEqual(["old question"]);
  });

  it("works without storage, and says so", async () => {
    const web = site();
    const store = new ChatStore({ local: null, session: null, images: fakeImages(), origin: "", fetch: web.fetch, now: () => Date.now(), newId: () => crypto.randomUUID(), withLock: async (_n, work) => (await work(), true) });
    await ask(store, "one");
    store.newChat();
    await ask(store, "two");
    expect(store.getSnapshot().kept).toBe("nowhere");
    expect(titles(store)).toHaveLength(2);
  });

  it("makes room by dropping the oldest chats when the browser is full, never the open one", async () => {
    const b = browser(site(), 12_000);
    const store = b.tab();
    b.web.server.reply = () => says("x".repeat(3_000));
    for (const text of ["one", "two", "three", "four", "five"]) {
      store.newChat();
      await ask(store, text);
      await settle(1000);
    }
    const kept = titles(b.reload(store));
    expect(kept[0]).toBe("five");
    expect(kept).not.toContain("one");
    expect(kept.length).toBeGreaterThan(1);
  });

  it("keeps a bounded number of chats", async () => {
    const store = browser().tab();
    for (let i = 0; i < MAX_CHATS + 3; i++) {
      store.newChat();
      await ask(store, `question ${i}`);
    }
    expect(store.getSnapshot().chats).toHaveLength(MAX_CHATS);
    expect(titles(store)[0]).toBe(`question ${MAX_CHATS + 2}`);
  });
});

describe("a turn that was cut", () => {
  it("by a reload: the question and what had arrived are kept, and nothing is sent until the visitor retries", async () => {
    const b = browser();
    const one = b.tab();
    let answer!: ReturnType<typeof slow>;
    b.web.server.reply = (_body, signal) => (answer = slow(signal)).response;
    one.send("how do I add it?");
    await settle();
    answer.write({ type: "tool_call", id: "t1", name: "player", label: "Skipping" });
    answer.write({ type: "tool_result", id: "t1", ok: true, summary: "Skipped." });
    answer.write({ type: "text", delta: "You can" });
    await settle(1500);
    one.flush();

    const two = b.reload(one);
    const { messages, streaming } = two.getSnapshot();
    expect(streaming).toBe(false);
    expect(messages.map((m) => [m.text, m.cut])).toEqual([["how do I add it?", undefined], ["You can", true]]);
    await settle(60_000);
    expect(b.web.actions()).toHaveLength(1);

    b.web.server.reply = () => says("Use the button.");
    two.retry();
    await settle(10);
    const again = two.getSnapshot().messages;
    expect(again.map((m) => m.text)).toEqual(["how do I add it?", "Use the button."]);
    expect(again[1].cut).toBeUndefined();
    // The action that already ran stays visible, and the model is told about it.
    expect(again[1].tools?.map((t) => t.label)).toEqual(["Skipping"]);
    expect(b.web.actions().at(-1)?.body).toContain("Do not run those actions again");
  });

  it("before anything arrived: the question stays, without an answer", async () => {
    const b = browser();
    const one = b.tab();
    b.web.server.reply = (_body, signal) => slow(signal).response;
    one.send("hello?");
    await settle();
    expect(texts(b.reload(one))).toEqual(["hello?"]);
  });

  it("by the connection: an error with the answer so far", async () => {
    const b = browser();
    const store = b.tab();
    b.web.server.reply = (_body, signal) => {
      const s = slow(signal);
      s.write({ type: "text", delta: "Half" });
      s.cut();
      return s.response;
    };
    await ask(store, "go");
    expect(store.getSnapshot()).toMatchObject({ streaming: false, error: { code: "network" } });
    expect(store.getSnapshot().messages[1]).toMatchObject({ text: "Half", cut: true });
  });

  it("by silence or by length: no turn runs forever", async () => {
    const b = browser();
    const store = b.tab();
    b.web.server.reply = (_body, signal) => slow(signal).response;
    store.send("quiet");
    await settle(IDLE_TIMEOUT_MS + 1);
    expect(store.getSnapshot()).toMatchObject({ streaming: false, error: { code: "timeout" } });

    let answer!: ReturnType<typeof slow>;
    b.web.server.reply = (_body, signal) => (answer = slow(signal)).response;
    store.retry();
    await settle();
    for (let t = 0; t < TURN_TIMEOUT_MS && store.getSnapshot().streaming; t += 10_000) {
      answer.write({ type: "text", delta: "." });
      await settle(10_000);
    }
    expect(store.getSnapshot()).toMatchObject({ streaming: false, error: { code: "timeout" } });
  });

  it("by the visitor: what had arrived is the answer, with no error", async () => {
    const b = browser();
    const store = b.tab();
    let answer!: ReturnType<typeof slow>;
    b.web.server.reply = (_body, signal) => (answer = slow(signal)).response;
    store.send("tell me");
    await settle();
    answer.write({ type: "text", delta: "Enough" });
    await settle();
    store.stop();
    await settle();
    expect(store.getSnapshot()).toMatchObject({ streaming: false, error: null });
    expect(store.getSnapshot().messages[1].cut).toBeUndefined();
  });

  it("keeps an answer arriving in its own chat while another one is open", async () => {
    const b = browser();
    const store = b.tab();
    let answer!: ReturnType<typeof slow>;
    b.web.server.reply = (_body, signal) => (answer = slow(signal)).response;
    store.send("slow one");
    await settle();
    const first = store.getSnapshot().currentId;
    store.newChat();
    expect(store.getSnapshot().streaming).toBe(false);
    expect(store.getSnapshot().chats[0].answering).toBe(true);
    answer.write({ type: "text", delta: "late" });
    answer.write({ type: "done" } as AssistantEvent);
    answer.cut();
    await settle();
    expect(store.getSnapshot().messages).toEqual([]);
    store.open(first);
    expect(texts(store)).toEqual(["slow one", "late"]);
  });
});

describe("actions on a server", () => {
  const card = (expiresAt: number): AssistantEvent => ({ type: "confirm", id: "c1", title: "Clear the queue", lines: ["12 songs"], token: "tok-secret", expiresAt });
  const withCard = async (b = browser()) => {
    const store = b.tab();
    b.web.server.reply = () => stream(card(Date.now() + 300_000), { type: "done" } as AssistantEvent);
    await ask(store, "clear the queue");
    return { b, store, message: store.getSnapshot().messages[1] };
  };

  it("never run again because a chat was restored, opened, synced or shown in another tab", async () => {
    const { b, store, message } = await withCard();
    await store.confirm(message.id, "c1", COPY);
    expect(store.getSnapshot().messages[1].confirms?.[0]).toMatchObject({ state: "done", outcome: "Cleared." });
    const ran = b.web.actions().length;
    expect(ran).toBe(2);

    const again = b.reload(store);
    b.web.server.user = ALICE.discordId;
    again.setAccount(ALICE.code);
    await settle(60_000);
    const id = again.getSnapshot().currentId;
    again.newChat();
    again.open(id);
    const other = b.tab();
    await settle(60_000);
    for (const s of [again, other]) await s.confirm(message.id, "c1", COPY);
    expect(b.web.actions()).toHaveLength(ran);
    expect(again.getSnapshot().messages[1].confirms?.[0].state).toBe("done");
  });

  it("cannot be confirmed from a restored card, and its token is never written down", async () => {
    const { b, store, message } = await withCard();
    expect([...b.local.data.values()].join()).not.toContain("tok-secret");
    const again = b.reload(store);
    expect(again.getSnapshot().messages[1].confirms?.[0]).toMatchObject({ state: "expired" });
    await again.confirm(message.id, "c1", COPY);
    expect(b.web.actions()).toHaveLength(1);
  });

  it("come back as unknown when the page went away before the result", async () => {
    const { b, store, message } = await withCard();
    b.web.server.confirm = () => new Promise(() => undefined);
    void store.confirm(message.id, "c1", COPY);
    await settle();
    const again = b.reload(store);
    expect(again.getSnapshot().messages[1].confirms?.[0].state).toBe("unknown");
    await ask(again, "did it work?");
    expect(b.web.actions().at(-1)?.body).toContain("result unknown: Clear the queue");
  });
});

describe("two tabs", () => {
  it("add to different chats without overwriting each other", async () => {
    const b = browser();
    const one = b.tab();
    const two = b.tab();
    await ask(one, "from tab one");
    await ask(two, "from tab two");
    expect(titles(one).sort()).toEqual(["from tab one", "from tab two"]);
    expect(titles(two).sort()).toEqual(["from tab one", "from tab two"]);
    expect(texts(one)).toEqual(["from tab one", "ok"]);
  });

  it("add to the same chat without losing a turn", async () => {
    const b = browser();
    const one = b.tab();
    await ask(one, "first");
    const two = b.tab();
    await ask(two, "second");
    await ask(one, "third");
    for (const store of [one, two, b.tab()]) expect(texts(store)).toEqual(["first", "ok", "second", "ok", "third", "ok"]);
  });

  it("answer one question at a time in one chat", async () => {
    const b = browser();
    const one = b.tab();
    await ask(one, "first");
    const two = b.tab();
    b.web.server.reply = (_body, signal) => slow(signal).response;
    one.send("slow");
    await settle();
    await ask(two, "me too");
    expect(two.getSnapshot().error).toEqual({ code: "other_tab" });
    expect(two.getSnapshot().messages.map((m) => m.text)).toContain("me too");
  });

  it("see a deletion, and do not write the chat back", async () => {
    const b = browser();
    const one = b.tab();
    await ask(one, "secret");
    const two = b.tab();
    one.remove(one.getSnapshot().currentId);
    expect(two.getSnapshot().chats).toEqual([]);
    expect([...b.local.data.keys()].some((k) => k.startsWith("bypass_chats_v1:"))).toBe(false);
  });
});

describe("the account", () => {
  const signIn = async (b: ReturnType<typeof browser>, store: ChatStore, who = ALICE) => {
    b.web.server.user = who.discordId;
    store.setAccount(who.code);
    await settle(10);
  };

  it("takes in the chats made signed out, once, and shows them on another device", async () => {
    const web = site();
    const laptop = browser(web);
    const store = laptop.tab();
    await ask(store, "made signed out");
    await signIn(laptop, store);
    expect(store.getSnapshot()).toMatchObject({ kept: "account", syncFailed: false });
    expect(titles(store)).toEqual(["made signed out"]);
    expect(laptop.local.data.has(chatKey(LOCAL_SCOPE, store.getSnapshot().currentId))).toBe(false);

    const again = laptop.reload(store);
    await signIn(laptop, again);
    expect(web.db.rows).toHaveLength(1);

    const phone = browser(web);
    const other = phone.tab();
    await signIn(phone, other);
    expect(titles(other)).toEqual(["made signed out"]);
    other.open(other.getSnapshot().chats[0].id);
    expect(other.getSnapshot().loading).toBe(true);
    other.send("too early");
    await settle(10);
    expect(texts(other)).toEqual(["made signed out", "ok"]);

    await ask(other, "from the phone");
    await settle(20_000);
    again.sync();
    await settle(10);
    expect(texts(again)).toEqual(["made signed out", "ok", "from the phone", "ok"]);
  });

  it("deletes on the server and on the other device, even while the account is unreachable", async () => {
    const web = site();
    const laptop = browser(web);
    const phone = browser(web);
    const one = laptop.tab();
    await signIn(laptop, one);
    await ask(one, "delete me");
    const two = phone.tab();
    await signIn(phone, two);
    two.open(two.getSnapshot().chats[0].id);
    await settle(10);

    web.server.down = true;
    one.remove(one.getSnapshot().currentId);
    await settle(10);
    expect(one.getSnapshot()).toMatchObject({ chats: [], syncFailed: true });
    const back = laptop.reload(one);
    web.server.down = false;
    await signIn(laptop, back);
    expect(titles(back)).toEqual([]);

    // The phone has not heard of it and adds a turn: the chat must not come back.
    await ask(two, "still here?");
    expect(two.getSnapshot().chats).toEqual([]);
    expect(JSON.stringify(web.db.rows)).not.toContain("delete me");
  });

  it("keeps changes here while it is unreachable and saves them when it answers", async () => {
    const b = browser();
    const store = b.tab();
    await signIn(b, store);
    b.web.server.down = true;
    store.send("offline question");
    await settle(10);
    expect(store.getSnapshot()).toMatchObject({ syncFailed: true, error: { code: "network" } });
    expect(b.web.db.rows).toEqual([]);
    b.web.server.down = false;
    await settle(31_000);
    expect(store.getSnapshot().syncFailed).toBe(false);
    expect(b.web.db.rows).toHaveLength(1);
  });

  it("leaves nothing of the account behind on sign-out, for the next person either", async () => {
    const b = browser();
    const store = b.tab();
    await signIn(b, store);
    await ask(store, "alice's secret");
    b.web.server.user = null;
    store.setAccount(null);
    await settle(10);
    expect(store.getSnapshot()).toMatchObject({ chats: [], messages: [], kept: "browser" });
    expect([...b.local.data.values()].join()).not.toContain("alice's secret");

    await signIn(b, store, BOB);
    expect(titles(store)).toEqual([]);
    expect(new Set(b.web.db.rows.map((r) => r.userId))).toEqual(new Set([ALICE.discordId]));
    await signIn(b, store, ALICE);
    expect(titles(store)).toEqual(["alice's secret"]);
  });

  it("notices a session that ended elsewhere", async () => {
    const b = browser();
    const store = b.tab();
    await signIn(b, store);
    await ask(store, "mine");
    b.web.server.user = null;
    await ask(store, "again");
    expect(store.getSnapshot()).toMatchObject({ chats: [], kept: "browser" });
    expect(b.local.data.has(SCOPE_KEY)).toBe(false);
  });

  it("deletes everything only when the account confirms it", async () => {
    const b = browser();
    const store = b.tab();
    await signIn(b, store);
    await ask(store, "one");
    b.web.server.down = true;
    const failed = store.removeAll();
    await settle(10);
    expect(await failed).toBe(false);
    expect(titles(store)).toEqual(["one"]);
    b.web.server.down = false;
    const done = store.removeAll();
    await settle(10);
    expect(await done).toBe(true);
    expect(titles(store)).toEqual([]);
    expect(b.web.db.rows.every((r) => r.deletedAt !== null)).toBe(true);
  });

  it("says a chat could not be loaded instead of loading forever", async () => {
    const web = site();
    const laptop = browser(web);
    const one = laptop.tab();
    await signIn(laptop, one);
    await ask(one, "hello");
    const phone = browser(web);
    const two = phone.tab();
    await signIn(phone, two);
    web.server.down = true;
    two.open(two.getSnapshot().chats[0].id);
    await settle(10);
    expect(two.getSnapshot()).toMatchObject({ loading: false, loadFailed: true });
    web.server.down = false;
    two.open(two.getSnapshot().currentId);
    await settle(10);
    expect(texts(two)).toEqual(["hello", "ok"]);
  });
});

describe("images", () => {
  const photo = (n: number): NewImage => ({ id: `photo-000${n}`, w: 1568, h: 1176, blob: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), `photo ${n}`], { type: "image/jpeg" }) });
  const showing = async (store: ChatStore, text: string, ...images: NewImage[]) => {
    store.send(text, images);
    await settle(10);
  };
  /** How many images each message of the last request carried. */
  const carried = (b: ReturnType<typeof browser>) => JSON.parse(b.web.actions().at(-1)!.body).messages.map((m: { images?: string[] }) => m.images?.length ?? 0);

  it("reach the model, stay in the question after a reload and go along with the next one", async () => {
    const b = browser();
    const one = b.tab();
    await showing(one, "what is this?", photo(1), photo(2));
    expect(carried(b)).toEqual([2]);
    const two = b.reload(one);
    expect(two.getSnapshot().messages[0].images).toEqual([{ id: "photo-0001", w: 1568, h: 1176 }, { id: "photo-0002", w: 1568, h: 1176 }]);
    expect(await (await two.image("photo-0001"))?.text()).toContain("photo 1");
    await ask(two, "are you sure?");
    expect(carried(b)).toEqual([2, 0, 0]);
  });

  it("go with their chat: deleted with it, and with all of them, while another chat keeps its own", async () => {
    const b = browser();
    const store = b.tab();
    await showing(store, "first", photo(1));
    store.newChat();
    await showing(store, "second", photo(2));
    expect([...b.images.kept.keys()]).toEqual(["photo-0001", "photo-0002"]);
    store.remove(store.getSnapshot().currentId);
    await settle(10);
    expect([...b.images.kept.keys()]).toEqual(["photo-0001"]);
    expect(await store.image("photo-0002")).toBeNull();
    await store.removeAll();
    await settle(10);
    expect(b.images.kept.size).toBe(0);
  });

  it("without room to save them, the question and its answer are kept and the page says what is not", async () => {
    const b = browser();
    b.images.full = true;
    const store = b.tab();
    await showing(store, "what is this?", photo(1));
    expect(texts(store)).toEqual(["what is this?", "ok"]);
    expect(store.getSnapshot().imageNotKept).toBe(true);
    expect(await store.image("photo-0001")).not.toBeNull();
    const again = b.reload(store);
    expect(texts(again)).toEqual(["what is this?", "ok"]);
    expect(await again.image("photo-0001")).toBeNull();
    await ask(again, "and now?");
    expect(b.web.actions().at(-1)!.body).toContain("You saw it when you answered");
  });

  it("go again with a retry", async () => {
    const b = browser();
    const store = b.tab();
    b.web.server.down = true;
    await showing(store, "what is this?", photo(1));
    expect(store.getSnapshot().error?.code).toBe("network");
    b.web.server.down = false;
    store.retry();
    await settle(10);
    expect(carried(b)).toEqual([1]);
    expect(texts(store)).toEqual(["what is this?", "ok"]);
  });

  it("never go to the account, only their place does: another device shows the chat without them", async () => {
    const web = site();
    const phone = browser(web);
    const laptop = browser(web);
    web.server.user = ALICE.discordId;
    const store = phone.tab();
    store.setAccount(ALICE.code);
    await settle(3_000);
    await showing(store, "what is this?", photo(1));
    await settle(3_000);
    const saves = web.calls.filter((c) => c.method === "PUT");
    expect(saves.length).toBeGreaterThan(0);
    for (const save of saves) expect(save.body).not.toContain(btoa("photo 1").slice(0, 8));

    const other = laptop.tab();
    other.setAccount(ALICE.code);
    await settle(3_000);
    other.open(other.getSnapshot().chats[0].id);
    await settle(3_000);
    expect(other.getSnapshot().messages[0].images).toEqual([{ id: "photo-0001", w: 1568, h: 1176 }]);
    expect(await other.image("photo-0001")).toBeNull();
    await ask(other, "and now?");
    expect(carried(laptop)).toEqual([0, 0, 0]);
  });

  it("leave the browser when the account signs out", async () => {
    const b = browser();
    b.web.server.user = ALICE.discordId;
    const store = b.tab();
    store.setAccount(ALICE.code);
    await settle(3_000);
    await showing(store, "what is this?", photo(1));
    expect(b.images.kept.size).toBe(1);
    b.web.server.user = null;
    store.setAccount(null);
    await settle(10);
    expect(b.images.kept.size).toBe(0);
  });
});
