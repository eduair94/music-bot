import { describe, expect, it } from "vitest";
import { languageRedirectUrl } from "./language-redirect";

const at = (path: string) => languageRedirectUrl(new URL(`http://0.0.0.0:3000${path}`), new Headers({ host: "bypassmusicbot.com" }));

describe("languageRedirectUrl", () => {
  it.each([
    ["/pt", "/pt-BR"],
    ["/pt/commands/play?utm_source=chatgpt.com", "/pt-BR/commands/play?utm_source=chatgpt.com"],
    ["/pt-PT/install", "/pt-BR/install"],
    ["/zh", "/zh-CN"],
    ["/zh-Hans/", "/zh-CN/"],
    ["/es-AR/install", "/es/install"],
    ["/en-US", "/"],
    ["/en-gb/install", "/install"],
  ])("sends %s to the language the site has", (from, to) => {
    expect(at(from)).toBe(`https://bypassmusicbot.com${to}`);
  });

  it.each(["/", "/es", "/ES", "/pt-BR/install", "/pt-br", "/zh-cn", "/zh-TW", "/it", "/install", "/ptarmigan", "/es%2F", "//pt"])("leaves %s alone", (path) => {
    expect(at(path)).toBeNull();
  });

  it("stays on the machine it was asked on in development", () => {
    expect(languageRedirectUrl(new URL("http://localhost:3000/pt"), new Headers({ host: "localhost:3000" }))).toBe("http://localhost:3000/pt-BR");
  });
});
