import { beforeEach, describe, expect, it, vi } from "vitest";
import { chatRoutes, MAX_CHAT_BODY_BYTES } from "./chat-http";
import { answerId, CHAT_TTL_MS, MAX_CHATS, type Chat, type UiMessage } from "./chat-model";
import { memoryChatRepo } from "./memory-chat-repo";

const NOW = 1_800_000_000_000;
const ALICE = "100000000000000001";
const BOB = "200000000000000002";
const ID = "chat-0001";

const turn = (id: string, at: number, text = `ask ${id}`): UiMessage[] => [
  { id, role: "user", text, at },
  { id: answerId(id), role: "assistant", text: `re ${id}`, at: at + 1 },
];
const chat = (messages: UiMessage[], over: Partial<Chat> = {}): Chat => ({ id: ID, title: "Private title", titleAt: 0, createdAt: NOW - 1000, updatedAt: NOW - 500, messages, ...over });

let db: ReturnType<typeof memoryChatRepo>;
let user: string | null;
let now: number;
let api: ReturnType<typeof chatRoutes>;

beforeEach(() => {
  db = memoryChatRepo();
  user = ALICE;
  now = NOW;
  api = chatRoutes({ repo: db.repo, userId: async () => user, now: () => now });
});

const at = (chatId: unknown) => ({ params: Promise.resolve({ chatId: chatId as string }) });
const request = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request("https://site.test/api/assistant/chats", {
    method,
    headers: { "sec-fetch-site": "same-origin", ...headers },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
const save = (body: unknown, id: unknown = ID) => api.save(request("PUT", body), at(id));
const read = (id: unknown = ID) => api.read(request("GET"), at(id));
const list = async () => (await (await api.list(request("GET"))).json()) as { chats: { id: string; title: string; rev: number }[]; deleted: string[] };

describe("one member and another member's chat", () => {
  beforeEach(async () => {
    expect((await save(chat(turn("q1", 1)))).status).toBe(200);
    user = BOB;
  });

  it("cannot read it or see it in the list", async () => {
    expect((await read()).status).toBe(404);
    expect(await list()).toEqual({ chats: [], deleted: [] });
  });

  it("cannot rename it or add to it: the same id makes their own chat", async () => {
    expect((await save(chat(turn("q9", 9, "from bob"), { title: "Bob was here", titleAt: NOW }))).status).toBe(200);
    user = ALICE;
    const { chat: mine } = (await (await read()).json()) as { chat: Chat };
    expect(mine.title).toBe("Private title");
    expect(mine.messages.map((m) => m.text)).toEqual(["ask q1", "re q1"]);
  });

  it("cannot delete it, alone or with everything", async () => {
    await api.remove(request("DELETE"), at(ID));
    await api.clear(request("DELETE"));
    user = ALICE;
    expect((await read()).status).toBe(200);
    expect((await list()).deleted).toEqual([]);
  });

  it("gets nothing at all when signed out", async () => {
    user = null;
    for (const res of [await read(), await save(chat(turn("q1", 1))), await api.list(request("GET")), await api.remove(request("DELETE"), at(ID)), await api.clear(request("DELETE"))]) expect(res.status).toBe(401);
  });
});

describe("what the browser sends", () => {
  it("never reaches the database as an id unless it is one", async () => {
    const spies = Object.values(db.repo).map((fn) => vi.fn(fn));
    const keys = Object.keys(db.repo) as (keyof typeof db.repo)[];
    keys.forEach((k, i) => Object.assign(db.repo, { [k]: spies[i] }));
    for (const id of [{ $ne: null }, { $gt: "" }, "$where", "a.b", "", "x".repeat(200), ["chat-0001"]]) {
      expect((await read(id)).status).toBe(404);
      expect((await save(chat(turn("q1", 1), { id: id as string }), id)).status).toBe(400);
      expect((await api.remove(request("DELETE"), at(id))).status).toBe(400);
    }
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it("is stored field by field: no operators, no extra keys, no confirm token", async () => {
    const [ask, reply] = turn("q1", 1);
    const evil = {
      ...chat([]),
      userId: BOB,
      $set: { userId: BOB },
      messages: [{ ...ask, $rename: { a: "b" } }, { ...reply, confirms: [{ id: "c1", title: "Clear", lines: [], token: "tok-secret", expiresAt: NOW, state: "pending", $x: 1 }] }],
    };
    expect((await save(evil)).status).toBe(200);
    const stored = JSON.stringify(db.rows);
    expect(stored).not.toMatch(/\$|tok-secret/);
    expect(db.rows.map((r) => r.userId)).toEqual([ALICE]);
  });

  it("is refused from another site, when it is too large, not JSON, or about another chat", async () => {
    const body = chat(turn("q1", 1));
    expect((await api.save(request("PUT", body, { "sec-fetch-site": "cross-site" }), at(ID))).status).toBe(403);
    expect((await api.clear(request("DELETE", undefined, { "sec-fetch-site": "cross-site" }))).status).toBe(403);
    expect((await save("{")).status).toBe(400);
    expect((await save(JSON.stringify({ ...body, pad: "x".repeat(MAX_CHAT_BODY_BYTES) }))).status).toBe(400);
    expect((await save(body, "chat-0002")).status).toBe(400);
    expect(db.rows).toEqual([]);
  });

  it("is limited per member", async () => {
    let status = 200;
    for (let i = 0; i < 130 && status === 200; i++) status = (await api.list(request("GET"))).status;
    expect(status).toBe(429);
    user = BOB;
    expect((await api.list(request("GET"))).status).toBe(200);
  });

  it("does not end up in the logs when the database fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    db.repo.find = async () => {
      throw new Error("failed on { title: 'Private title' }");
    };
    const res = await save(chat(turn("q1", 1)));
    expect(res.status).toBe(500);
    expect(JSON.stringify([log.mock.calls, await res.json()])).not.toContain("Private title");
    log.mockRestore();
  });
});

describe("saving", () => {
  it("merges two devices' turns instead of overwriting", async () => {
    await save(chat(turn("q1", 1)));
    await save(chat([...turn("q1", 1), ...turn("q2", 10)]));
    const res = await save(chat([...turn("q1", 1), ...turn("q3", 5)]));
    const body = (await res.json()) as { rev: number; chat: Chat };
    expect(body.chat.messages.filter((m) => m.role === "user").map((m) => m.id)).toEqual(["q1", "q3", "q2"]);
    expect(body.rev).toBe(3);
  });

  it("does not count a copy with nothing new as a change", async () => {
    await save(chat(turn("q1", 1)));
    expect(((await (await save(chat(turn("q1", 1)))).json()) as { rev: number }).rev).toBe(1);
  });

  it("reads again when another save got in between", async () => {
    await save(chat(turn("q1", 1)));
    const { replace } = db.repo;
    let raced = false;
    db.repo.replace = async (owner, next, rev, expires) => {
      if (!raced) {
        raced = true;
        await replace(owner, chat([...turn("q1", 1), ...turn("q2", 10)]), rev, expires);
      }
      return replace(owner, next, rev, expires);
    };
    const body = (await (await save(chat([...turn("q1", 1), ...turn("q3", 5)]))).json()) as { chat: Chat };
    expect(body.chat.messages).toHaveLength(6);
  });

  it("keeps the newest chats when there are too many", async () => {
    for (let i = 0; i < MAX_CHATS + 1; i++) await save(chat(turn("q1", 1), { id: `chat-${1000 + i}`, updatedAt: NOW - 100_000 + i }), `chat-${1000 + i}`);
    const { chats, deleted } = await list();
    expect(chats).toHaveLength(MAX_CHATS);
    expect(deleted).toEqual(["chat-1000"]);
  });

  it("does not list or take a chat past its age", async () => {
    await save(chat(turn("q1", 1)));
    now = NOW + CHAT_TTL_MS;
    expect((await list()).chats).toEqual([]);
    expect((await save(chat(turn("q1", 1)))).status).toBe(400);
  });
});

describe("deleting", () => {
  it("wipes the text and keeps another device from bringing the chat back", async () => {
    await save(chat(turn("q1", 1)));
    expect((await api.remove(request("DELETE"), at(ID))).status).toBe(200);
    expect((await read()).status).toBe(404);
    expect((await save(chat([...turn("q1", 1), ...turn("q2", 10)]))).status).toBe(410);
    expect(await list()).toEqual({ chats: [], deleted: [ID] });
    expect(JSON.stringify(db.rows)).not.toMatch(/ask q|Private/);
  });

  it("also holds for a chat the account never saw", async () => {
    await api.remove(request("DELETE"), at(ID));
    expect((await save(chat(turn("q1", 1)))).status).toBe(410);
  });

  it("can take every chat at once", async () => {
    await save(chat(turn("q1", 1)));
    await save(chat(turn("q1", 1), { id: "chat-0002" }), "chat-0002");
    expect((await api.clear(request("DELETE"))).status).toBe(200);
    expect((await list()).chats).toEqual([]);
    expect((await save(chat(turn("q1", 1)))).status).toBe(410);
  });
});
