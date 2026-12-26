import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { Markdown } from "../web/src/components/Markdown";

/** Rendering must always terminate: a stray line that no block handler claims
 * once hung the parser in an infinite loop and froze the dashboard tab. */
function render(text: string): string {
  return renderToStaticMarkup(createElement(Markdown, { text }));
}

describe("Markdown renderer", () => {
  test("an indented heading renders once and does not hang", () => {
    const html = render(" # Done");
    expect(html).toContain("Done");
    // One heading, not a runaway pile of empty paragraphs.
    expect(html).not.toContain("<p></p><p></p>");
  });

  test("up to three leading spaces still render as a heading", () => {
    expect(render("   ## Overview")).toContain("Overview");
  });

  test("a plain column-0 heading is unaffected", () => {
    expect(render("# Title")).toContain("Title");
  });

  test("mixed content with an indented heading terminates", () => {
    const html = render("Intro paragraph.\n\n  # Section\n\nMore text.");
    expect(html).toContain("Intro paragraph.");
    expect(html).toContain("Section");
    expect(html).toContain("More text.");
  });
});
