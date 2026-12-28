import { ComponentType } from "discord.js";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import feedback, { buildFeedbackModal } from "../../commands/feedback";
import en from "../../locales/en.json";
import { songOfFailedNote } from "../../services/feedback/open";
import { getComponentHandler } from "../../structs/componentRouter";

const LOCALES = join(__dirname, "..", "..", "locales");

describe("/feedback", () => {
  it("is a user-installable command with an English description", () => {
    const json = feedback.data.toJSON();
    expect(json.name).toBe("feedback");
    expect(json.description).toBe(en.feedback.description);
    expect(json.description.length).toBeLessThanOrEqual(100);
    expect(feedback.userInstallable).toBe(true);
  });

  it("builds a valid modal: optional kind select + required message + opt-in quote checkbox", () => {
    const modal = buildFeedbackModal().toJSON() as any;
    expect(modal.custom_id).toBe("feedback:submit");
    expect(modal.title.length).toBeLessThanOrEqual(45);
    expect(modal.components).toHaveLength(3);
    const [kindLabel, messageLabel, quoteLabel] = modal.components;
    expect(kindLabel.type).toBe(ComponentType.Label);
    expect(kindLabel.label.length).toBeLessThanOrEqual(45);
    expect(kindLabel.component).toMatchObject({ type: ComponentType.StringSelect, custom_id: "kind", required: false });
    expect(kindLabel.component.options.map((o: any) => o.value)).toEqual(["idea", "bug", "praise", "other"]);
    expect(messageLabel.label.length).toBeLessThanOrEqual(45);
    expect(messageLabel.description.length).toBeLessThanOrEqual(100);
    expect(messageLabel.component).toMatchObject({ type: ComponentType.TextInput, custom_id: "message", required: true, max_length: 2000 });
    expect(quoteLabel.type).toBe(ComponentType.Label);
    expect(quoteLabel.label).toBe(en.feedback.quoteLabel);
    expect(quoteLabel.label.length).toBeLessThanOrEqual(45);
    expect(quoteLabel.description).toBe(en.feedback.quoteDescription);
    expect(quoteLabel.description.length).toBeLessThanOrEqual(100);
    // Consent is opt-in: never pre-ticked.
    expect(quoteLabel.component).toMatchObject({ type: ComponentType.Checkbox, custom_id: "quote" });
    expect(quoteLabel.component.default ?? false).toBe(false);
  });

  it("answers its modal through the persistent component router", () => {
    expect(getComponentHandler("feedback:submit")).not.toBeNull();
  });

  it("opens with the kind picked from a button, and the form remembers where", async () => {
    const showModal = vi.fn();
    const press = { user: { id: "u1" }, isButton: () => true, isModalSubmit: () => false, showModal } as any;
    const open = (id: string) => {
      const { handler, args } = getComponentHandler(id)!;
      return handler(press, args);
    };
    await open("feedback:open:bug:card");
    const modal = showModal.mock.calls[0][0].toJSON();
    expect(modal.custom_id).toBe("feedback:submit:card");
    expect(modal.components[0].component.options.filter((o: any) => o.default).map((o: any) => o.value)).toEqual(["bug"]);
    showModal.mockClear();
    await open("feedback:open:nonsense:card");
    expect(showModal).not.toHaveBeenCalled();
  });

  it("reads the failed song from its note in every language", () => {
    for (const file of readdirSync(LOCALES)) {
      const { player } = JSON.parse(readFileSync(join(LOCALES, file), "utf8"));
      expect(songOfFailedNote(`⚠️ ${player.trackFailed.replace("{title}", "Song (Live)")}`), file).toEqual({ title: "Song (Live)" });
    }
    expect(songOfFailedNote(undefined)).toBeNull();
  });
});
