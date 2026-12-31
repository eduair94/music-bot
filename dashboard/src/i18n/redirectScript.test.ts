import { describe, expect, it } from "vitest";
import { REDIRECT_SCRIPT } from "./redirectScript";

/** Open `href` with these browser languages: where the script sends the visitor, and the address it leaves behind (the next page's referrer). */
function open(href: string, languages: string[], cookie = "") {
  const location = Object.assign(new URL(href), { replace: (to: string) => void (sent = to) });
  let sent: string | null = null;
  const history = { state: null, replaceState: (_s: unknown, _t: string, to: string) => void (location.href = new URL(to, location).href) };
  new Function("location", "history", "navigator", "document", REDIRECT_SCRIPT)(location, history, { languages }, { cookie });
  return { sent, left: location.pathname + location.search };
}

describe("the language redirect", () => {
  it("does not take Discord's OAuth code along, nor leave it as the referrer", () => {
    expect(open("https://x.test/invite/added?code=s3cret&guild_id=1&permissions=8", ["es-AR", "en"])).toEqual({
      sent: "/es/invite/added?guild_id=1&permissions=8",
      left: "/invite/added?guild_id=1&permissions=8",
    });
  });

  it("keeps the rest of the address", () => {
    expect(open("https://x.test/?utm_source=chatgpt.com#features", ["pt-PT"]).sent).toBe("/pt-BR?utm_source=chatgpt.com#features");
    expect(open("https://x.test/commands", ["it", "ja"]).sent).toBe("/ja/commands");
  });

  it("leaves English visitors and the picked language alone", () => {
    expect(open("https://x.test/invite/added?guild_id=1", ["en-US", "es"]).sent).toBeNull();
    expect(open("https://x.test/commands", ["es"], "a=1; NEXT_LOCALE=en").sent).toBeNull();
  });
});
