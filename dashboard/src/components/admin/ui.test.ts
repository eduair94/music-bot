import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ConsoleTable, Row } from "./ui";

function render(numeric = false) {
  const row = h(Row, { className: "row" }, h("td", null, "Guild"), h("td", null, "12"), h("td", null, "2d"));
  return renderToStaticMarkup(
    h(ConsoleTable, { headers: ["Server", "Members", "Joined"], minWidth: 700, numeric, children: row }),
  );
}

describe("ConsoleTable", () => {
  it("stacks on phones and keeps its min width only from md up", () => {
    const html = render();
    expect(html).toContain('class="stack-table w-full text-sm md:min-w-(--table-min)"');
    expect(html).toContain("--table-min:700px");
    expect(html).toContain('class="console-stack md:overflow-x-auto"');
    expect(html).not.toMatch(/class="overflow-x-auto"/);
  });

  it("labels every cell after the first with its column name", () => {
    const html = render();
    expect(html).toContain("<td>Guild</td>");
    expect(html).toContain('<td data-label="Members">12</td>');
    expect(html).toContain('<td data-label="Joined">2d</td>');
    expect(html).toContain('<tr class="row">');
  });

  it("right-aligns the numeric columns' headers only when asked", () => {
    expect(render(true)).toMatch(/<th scope="col" class="[^"]*text-right"[^>]*>Members<\/th>/);
    expect(render(false)).not.toContain("text-right");
  });
});
