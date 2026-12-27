import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { JsonLd } from "./JsonLd";

const PAGES = join(__dirname, "../app");

describe("a page's structured data", () => {
  const html = renderToStaticMarkup(
    <JsonLd data={{ "@context": "https://schema.org", "@graph": [{ "@type": "WebSite", name: "</script><b>Bypass" }] }} />,
  );
  const body = /^<script type="application\/ld\+json">(.*)<\/script>$/.exec(html)?.[1] ?? "";

  it("reads as one object that names its context", () => {
    // What the helper of BYPASS-WEB-2 does with every block it finds.
    expect(JSON.parse(body)["@context"].toLowerCase()).toBe("https://schema.org");
    expect(JSON.parse(body)["@graph"][0].name).toBe("</script><b>Bypass");
  });

  it("can't be closed early by its own text", () => {
    expect(body).not.toContain("<");
  });

  it("is written by this component on every page", () => {
    const others = readdirSync(PAGES, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".tsx"))
      .filter((file) => readFileSync(join(PAGES, file), "utf8").includes("application/ld+json"));
    expect(others).toEqual([]);
  });
});
