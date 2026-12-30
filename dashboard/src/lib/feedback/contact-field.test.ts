import { describe, expect, it } from "vitest";
import { EMPTY_CONTACT, withAccountEmail } from "./contact-field";

describe("the reply-to field of the feedback dialog", () => {
  const filled = withAccountEmail(EMPTY_CONTACT, "ada@example.com");

  it("starts with the email of the signed-in account", () => {
    expect(filled.value).toBe("ada@example.com");
  });

  it("stays empty when signed out, and for an account without an email", () => {
    expect(withAccountEmail(EMPTY_CONTACT, undefined).value).toBe("");
    expect(withAccountEmail(EMPTY_CONTACT, null).value).toBe("");
  });

  it("keeps what the person typed, also before the session arrived", () => {
    const typed = { ...EMPTY_CONTACT, value: "ada#1234" };
    expect(withAccountEmail(typed, "ada@example.com").value).toBe("ada#1234");
    expect(withAccountEmail({ ...filled, value: "other@example.com" }, undefined).value).toBe("other@example.com");
  });

  it("does not fill again a field cleared by hand", () => {
    expect(withAccountEmail({ ...filled, value: "" }, "ada@example.com").value).toBe("");
  });

  it("does not keep the email of the previous account", () => {
    expect(withAccountEmail(filled, "bob@example.com").value).toBe("bob@example.com");
    expect(withAccountEmail(filled, undefined).value).toBe("");
  });
});
