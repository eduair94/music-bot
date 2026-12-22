import { NextIntlClientProvider } from "next-intl";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import assistant from "../../../messages/en/assistant.json";
import type { ConfirmCard, UiMessage } from "../../lib/assistant/chat-model";
import { ChatList, type ChatListProps } from "./ChatList";
import { MessageList } from "./MessageList";
import { SKIN } from "./skin";

const NOW = 1_800_000_000_000;
const noop = () => undefined;
const render = (node: ReactElement) =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale="en" timeZone="UTC" now={new Date(NOW)} messages={{ assistant }}>
      {node}
    </NextIntlClientProvider>,
  );

const list = (state: Partial<ChatListProps["state"]> = {}) =>
  render(
    <ChatList
      id="list"
      skin={SKIN}
      active
      state={{
        chats: [
          { id: "chat-0001", title: "Volume help", updatedAt: NOW - 3 * 3_600_000, answering: false },
          { id: "chat-0002", title: "Premium", updatedAt: NOW - 86_400_000, answering: true },
        ],
        currentId: "chat-0001",
        kept: "browser",
        syncFailed: false,
        ...state,
      }}
      onOpen={noop}
      onEmptied={noop}
      onRename={noop}
      onRemove={noop}
      onRemoveAll={async () => true}
    />,
  );

describe("ChatList", () => {
  it("lists each chat with its time, marks the open one and names every button", () => {
    const html = list();
    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-current="true"[^>]*><span[^>]*>Volume help/);
    expect(html).toContain("3 hours ago");
    expect(html).toContain(assistant.chats.answering);
    for (const label of ["Rename “Volume help”", "Delete “Volume help”", "Rename “Premium”", "Delete “Premium”"]) expect(html).toContain(`aria-label="${label}"`);
    expect(html).toContain('data-clarity-mask="True"');
  });

  it("says where the chats are kept", () => {
    for (const kept of ["browser", "account", "nowhere"] as const) expect(list({ kept })).toContain(assistant.chats.kept[kept]);
    expect(list({ syncFailed: true })).toContain(assistant.chats.syncFailed.split("’")[0]);
  });

  it("offers nothing to delete when it is empty", () => {
    const html = list({ chats: [] });
    expect(html).toContain(assistant.chats.empty);
    expect(html).not.toContain(assistant.chats.deleteAll);
  });
});

describe("MessageList", () => {
  const ask: UiMessage = { id: "q", role: "user", text: "Clear the queue" };
  const reply = (extra: Partial<UiMessage>): UiMessage => ({ id: "q:a", role: "assistant", text: "", ...extra });
  const card = (over: Partial<ConfirmCard>): ConfirmCard => ({ id: "c", title: "Clear the queue", lines: [], expiresAt: Date.now() + 300_000, state: "pending", ...over });
  const show = (messages: UiMessage[], over: { streaming?: boolean; loading?: boolean; loadFailed?: boolean } = {}) =>
    render(
      <MessageList messages={messages} streaming={false} loading={false} loadFailed={false} error={null} skin={SKIN} origin="" path="/" active empty={<p>EMPTY</p>} onReload={noop} onRetry={noop} onConfirm={noop} onCancel={noop} {...over} />,
    );

  it("marks a question without an answer, and a cut answer, and offers to ask again", () => {
    expect(show([ask])).toContain(assistant.unanswered);
    expect(show([ask, reply({ text: "Half", cut: true })])).toContain(assistant.cutAnswer);
    for (const html of [show([ask]), show([ask, reply({ text: "Half", cut: true })])]) expect(html).toContain(`>${assistant.retry}</button>`);
    for (const html of [show([ask, reply({ text: "Whole" })]), show([ask, reply({ text: "Hal", cut: true })], { streaming: true })]) expect(html).not.toContain(assistant.retry);
  });

  it("offers Confirm only on a card that still has its token", () => {
    expect(show([ask, reply({ confirms: [card({ token: "t" })] })])).toContain(`>${assistant.confirm}</button>`);
    const restored = show([ask, reply({ confirms: [card({})] })]);
    expect(restored).not.toContain(`>${assistant.confirm}</button>`);
    expect(restored).toContain(assistant.expired);
    expect(show([ask, reply({ confirms: [card({ state: "unknown" })] })])).toContain(assistant.confirmUnknown);
  });

  it("says when a chat is loading or could not be loaded, not that it is empty", () => {
    expect(show([])).toContain("EMPTY");
    expect(show([], { loading: true })).toContain(assistant.chats.loading);
    expect(show([], { loadFailed: true })).toContain(assistant.chats.loadFailed);
    expect(show([], { loading: true })).not.toContain("EMPTY");
  });
});
