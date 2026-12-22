import { describe, expect, it } from "vitest";
import {
  answerId,
  CHAT_TTL_MS,
  cleanTitle,
  isChatId,
  isStale,
  MAX_CHAT_CHARS,
  MAX_CHAT_MESSAGES,
  mergeChats,
  parseChat,
  titleFrom,
  toSaved,
  type Chat,
  type UiMessage,
} from "./chat-model";

const NOW = 1_800_000_000_000;
const q = (id: string, at: number, text = id): UiMessage => ({ id, role: "user", text, at });
const a = (questionId: string, at: number, text = `re ${questionId}`, extra: Partial<UiMessage> = {}): UiMessage => ({ id: answerId(questionId), role: "assistant", text, at, ...extra });
const chat = (messages: UiMessage[], over: Partial<Chat> = {}): Chat => ({ id: "chat-0001", title: "T", titleAt: 0, createdAt: NOW - 1000, updatedAt: NOW, messages, ...over });

describe("isChatId", () => {
  it("takes the ids the browser makes and nothing a query could read as an operator", () => {
    expect(isChatId("0b0e7f6e-7c1e-4a53-9f0a-3f6f1a2b3c4d")).toBe(true);
    expect(isChatId("mb2x1k-1-ab12cd34")).toBe(true);
    for (const bad of ["", "short", "$gt", "a.b.c.d.e", "../../etc", "x".repeat(65), { $ne: null }, ["chat-0001"], null, 12345678]) expect(isChatId(bad), String(bad)).toBe(false);
  });
});

describe("titles", () => {
  it("come from the first question, on one line, cut at a word", () => {
    expect(titleFrom([q("1", 1, "  How do\n I add   Bypass? ")])).toBe("How do I add Bypass?");
    const long = titleFrom([q("1", 1, "Can you tell me which commands let me change the volume of the player in my server")]);
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long.endsWith("…")).toBe(true);
    expect(long).toBe("Can you tell me which commands let me change the volume of…");
  });

  it("typed by the visitor are trimmed and bounded, and never empty", () => {
    expect(cleanTitle("  My   chat ")).toBe("My chat");
    expect(cleanTitle("x".repeat(500))).toHaveLength(80);
    expect(cleanTitle("   ")).toBeNull();
    expect(cleanTitle({ $set: 1 })).toBeNull();
  });
});

describe("parseChat", () => {
  it("rebuilds a chat from known fields only", () => {
    const raw = { ...chat([q("q1", 1), a("q1", 2)]), $where: "1", owner: "someone else", messages: [{ ...q("q1", 1), $set: { x: 1 }, apiKey: "sk-1" }, a("q1", 2)] };
    const out = parseChat(raw, NOW);
    expect(Object.keys(out ?? {}).sort()).toEqual(["createdAt", "id", "messages", "title", "titleAt", "updatedAt"]);
    expect(Object.keys(out?.messages[0] ?? {}).sort()).toEqual(["at", "id", "role", "text"]);
  });

  it("keeps references to a question's images and never a picture or an address", () => {
    const image = { id: "img-00001", w: 1568, h: 1176 };
    const messages = [
      { ...q("q1", 1), images: [{ ...image, data: "/9j/AAAA", url: "javascript:alert(1)" }, { id: "$ne", w: 1, h: 1 }, { id: "img-00002", w: 0, h: 9 }, image, image] },
      { ...a("q1", 2), images: [image] },
      { ...q("q2", 3), images: "x" },
    ];
    const out = parseChat({ ...chat([]), messages }, NOW);
    expect(out?.messages.map((m) => m.images)).toEqual([[image], undefined, undefined]);
  });

  it("never lets a confirm token through, and leaves no card that could be pressed", () => {
    const card = { id: "c1", title: "Clear the queue", lines: ["12 songs"], token: "secret-token", expiresAt: NOW + 60_000, state: "pending" as const };
    const out = toSaved(chat([q("q1", 1), a("q1", 2, "", { confirms: [card, { ...card, id: "c2", state: "running" }, { ...card, id: "c3", state: "done", outcome: "Cleared." }] })]), NOW);
    expect(JSON.stringify(out)).not.toContain("secret-token");
    expect(out?.messages[1].confirms?.map((c) => c.state)).toEqual(["expired", "unknown", "done"]);
  });

  it("refuses what is not a chat, and a chat nobody asked anything in", () => {
    for (const bad of [null, [], "x", {}, { id: "chat-0001" }, chat([]), chat([a("q1", 1)]), chat([q("q1", 1)], { id: "$ne" })]) expect(parseChat(bad, NOW)).toBeNull();
  });

  it("drops the oldest turns past the limits and always keeps the last one", () => {
    const many = parseChat(chat(Array.from({ length: MAX_CHAT_MESSAGES }, (_, i) => [q(`q${i}`, i * 2 + 1), a(`q${i}`, i * 2 + 2)]).flat()), NOW);
    expect(many?.messages).toHaveLength(MAX_CHAT_MESSAGES);
    expect(many?.messages[0].role).toBe("user");
    expect(many?.messages.at(-1)?.id).toBe(answerId(`q${MAX_CHAT_MESSAGES - 1}`));

    const heavy = parseChat(chat(Array.from({ length: 10 }, (_, i) => [q(`q${i}`, i * 2 + 1), a(`q${i}`, i * 2 + 2, "x".repeat(9_000))]).flat()), NOW);
    const size = heavy?.messages.reduce((n, m) => n + m.text.length, 0) ?? 0;
    expect(size).toBeLessThanOrEqual(MAX_CHAT_CHARS);
    expect(heavy?.messages.at(-1)?.id).toBe(answerId("q9"));
  });

  it("does not believe a clock that runs far ahead", () => {
    const out = parseChat(chat([q("q1", NOW * 2)], { updatedAt: NOW * 2, titleAt: NOW * 2 }), NOW);
    expect(out?.updatedAt).toBeLessThanOrEqual(NOW + 5 * 60_000);
    expect(out?.titleAt).toBeLessThanOrEqual(NOW + 5 * 60_000);
  });
});

describe("mergeChats", () => {
  const base = [q("q1", 1), a("q1", 2)];

  it("keeps the turns of both copies, in the order they were asked, whichever comes first", () => {
    const one = chat([...base, q("q2", 10), a("q2", 11)]);
    const two = chat([...base, q("q3", 5), a("q3", 6)]);
    const ids = ["q1", "q1:a", "q3", "q3:a", "q2", "q2:a"];
    expect(mergeChats(one, two).messages.map((m) => m.id)).toEqual(ids);
    expect(mergeChats(two, one).messages.map((m) => m.id)).toEqual(ids);
  });

  it("is safe to repeat", () => {
    const one = chat([...base, q("q2", 10)]);
    const once = mergeChats(one, chat(base));
    expect(mergeChats(once, one)).toEqual(once);
  });

  it("takes the later version of an answer, and the live one on a tie", () => {
    const cut = chat([q("q1", 1), a("q1", 2, "half", { cut: true })]);
    const whole = chat([q("q1", 1), a("q1", 9, "half and the rest")]);
    expect(mergeChats(cut, whole).messages[1]).toMatchObject({ text: "half and the rest" });
    expect(mergeChats(whole, cut).messages[1]).toMatchObject({ text: "half and the rest" });
    expect(mergeChats(chat([q("q1", 1), a("q1", 2, "mine")]), chat([q("q1", 1), a("q1", 2, "saved")])).messages[1].text).toBe("mine");
  });

  it("keeps the last rename, and a rename over an automatic title", () => {
    const auto = chat(base, { title: "auto" });
    expect(mergeChats(auto, chat(base, { title: "named", titleAt: 5 })).title).toBe("named");
    expect(mergeChats(chat(base, { title: "newer", titleAt: 9 }), chat(base, { title: "named", titleAt: 5 })).title).toBe("newer");
  });
});

describe("isStale", () => {
  it("is true once nobody has written for the time limit", () => {
    expect(isStale({ updatedAt: NOW - CHAT_TTL_MS - 1 }, NOW)).toBe(true);
    expect(isStale({ updatedAt: NOW - CHAT_TTL_MS + 1 }, NOW)).toBe(false);
  });
});
