import { ComponentType } from "discord.js";
import { describe, expect, it } from "vitest";
import en from "../../locales/en.json";
import {
  buildReasonModal,
  buildSuggestionModal,
  quickFeedbackKind,
  quickFeedbackRecord
} from "../../services/feedback/quick";
import { feedbackEvent } from "../../services/telemetry/events";
import { buildFeedbackWebhookPayload } from "../../shared/feedbackWebhook";
import { FEEDBACK_REASONS } from "../../shared/growth";

// One-tap feedback (👍 / 👎 on the ended player card, the day-3 check-in)
// lands in the same `feedbacks` collection and staff channel as /feedback.

const user = { id: "1066182746399055993", username: "rook" };
const NOW = new Date("2026-12-15T12:00:00Z");

describe("quickFeedbackKind", () => {
  it("files a 👍 as praise and a suggestion as an idea", () => {
    expect(quickFeedbackKind({ rating: "up" })).toBe("praise");
    expect(quickFeedbackKind({ suggestion: "crossfade" })).toBe("idea");
  });

  it("files a 👎 by what went wrong", () => {
    expect(quickFeedbackKind({ rating: "down", reason: "sound" })).toBe("bug");
    expect(quickFeedbackKind({ rating: "down", reason: "notFound" })).toBe("bug");
    expect(quickFeedbackKind({ rating: "down", reason: "cutOut" })).toBe("bug");
    expect(quickFeedbackKind({ rating: "down", reason: "feature" })).toBe("idea");
    expect(quickFeedbackKind({ rating: "down", reason: "other" })).toBe("other");
  });
});

describe("quickFeedbackRecord", () => {
  it("keeps a session 👎 with its reason, text, server, member and last song", () => {
    const record = quickFeedbackRecord({
      source: "session",
      answer: { rating: "down", reason: "cutOut", text: "  stopped after 2 songs  " },
      user,
      guildId: "123456789012345678",
      locale: "es-ES",
      track: { title: "One More Time", author: "Daft Punk", url: "https://youtu.be/x" },
      now: NOW
    });
    expect(record).toEqual({
      kind: "bug",
      source: "session",
      rating: "down",
      reason: "cutOut",
      message: "stopped after 2 songs",
      userId: user.id,
      userName: "rook",
      guildId: "123456789012345678",
      locale: "es-ES",
      context: "session end",
      track: { title: "One More Time", author: "Daft Punk", url: "https://youtu.be/x" },
      status: "new",
      createdAt: NOW
    });
  });

  it("stores a 👍 with an empty message and a check-in suggestion as text", () => {
    const up = quickFeedbackRecord({ source: "checkin", answer: { rating: "up" }, user, guildId: "1", now: NOW });
    // Counted, not waiting in the owner's unread list.
    expect(up).toMatchObject({ kind: "praise", source: "checkin", rating: "up", message: "", context: "day-3 check-in", status: "read" });
    expect(up.reason).toBeUndefined();
    expect(up.track).toBeUndefined();

    const idea = quickFeedbackRecord({ source: "checkin", answer: { suggestion: "x".repeat(3000) }, user, guildId: "1", now: NOW });
    expect(idea.kind).toBe("idea");
    expect(idea.rating).toBeUndefined();
    expect(idea.message).toHaveLength(2000);
    expect(idea.status).toBe("new");
  });

  it("trims a long song title so the document stays small", () => {
    const record = quickFeedbackRecord({
      source: "session",
      answer: { rating: "up" },
      user,
      guildId: "1",
      track: { title: "t".repeat(500), author: "a".repeat(500), url: "https://x.test/" + "u".repeat(900) },
      now: NOW
    });
    expect(record.track!.title.length).toBeLessThanOrEqual(200);
    expect(record.track!.author!.length).toBeLessThanOrEqual(120);
    expect(record.track!.url!.length).toBeLessThanOrEqual(500);
  });
});

describe("the 👎 modal", () => {
  it("asks what went wrong (required pick) and what happened (optional text)", () => {
    const modal = buildReasonModal("session:reason:abc", en.sessionFeedback.modalTitle).toJSON() as any;
    expect(modal.custom_id).toBe("session:reason:abc");
    expect(modal.title).toBe(en.sessionFeedback.modalTitle);
    expect(modal.title.length).toBeLessThanOrEqual(45);
    const [reasonLabel, textLabel] = modal.components;
    expect(reasonLabel.type).toBe(ComponentType.Label);
    expect(reasonLabel.label.length).toBeLessThanOrEqual(45);
    expect(reasonLabel.component).toMatchObject({ type: ComponentType.StringSelect, custom_id: "reason", min_values: 1, max_values: 1 });
    expect(reasonLabel.component.required ?? true).toBe(true);
    expect(reasonLabel.component.options.map((o: any) => o.value)).toEqual([...FEEDBACK_REASONS]);
    expect(reasonLabel.component.options.map((o: any) => o.label)).toEqual(FEEDBACK_REASONS.map((r) => en.sessionFeedback.reasons[r]));
    expect(textLabel.label).toBe(en.sessionFeedback.textLabel);
    expect(textLabel.description.length).toBeLessThanOrEqual(100);
    expect(textLabel.component).toMatchObject({ type: ComponentType.TextInput, custom_id: "text", required: false, max_length: 2000 });
  });

  it("the suggestion modal is one required text box", () => {
    const modal = buildSuggestionModal("checkin:idea").toJSON() as any;
    expect(modal.custom_id).toBe("checkin:idea");
    expect(modal.title.length).toBeLessThanOrEqual(45);
    expect(modal.components).toHaveLength(1);
    expect(modal.components[0].label.length).toBeLessThanOrEqual(45);
    expect(modal.components[0].component).toMatchObject({ type: ComponentType.TextInput, custom_id: "text", required: true, min_length: 3 });
  });
});

describe("staff channel post", () => {
  it("shows the rating, the reason and the song", () => {
    const body = buildFeedbackWebhookPayload(
      quickFeedbackRecord({
        source: "session",
        answer: { rating: "down", reason: "sound", text: "" },
        user,
        guildId: "123456789012345678",
        track: { title: "One More Time", author: "Daft Punk" },
        now: NOW
      })
    );
    const fields = Object.fromEntries(body.embeds[0].fields.map((f) => [f.name, f.value]));
    expect(fields.Source).toBe("session · `session end`");
    expect(fields.Rating).toBe("👎");
    expect(fields.Reason).toBe("Sound quality");
    expect(fields.Song).toBe("`One More Time — Daft Punk`");
    expect(body.embeds[0].description).toBe("*(no message)*");
  });
});

describe("feedbackEvent", () => {
  it("records asks and answers for the weekly report", () => {
    expect(feedbackEvent({ guildId: "g", source: "session", event: "asked", now: NOW })).toEqual({
      kind: "feedback",
      ts: NOW,
      guildId: "g",
      source: "session",
      event: "asked"
    });
    expect(
      feedbackEvent({ guildId: "g", userId: "u", source: "checkin", event: "answered", rating: "down", reason: "feature", now: NOW })
    ).toEqual({ kind: "feedback", ts: NOW, guildId: "g", userId: "u", source: "checkin", event: "answered", rating: "down", reason: "feature" });
  });
});
