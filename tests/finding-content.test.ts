import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { FindingMarkdown, CodeSnippet, asMarkdown } from "../web/src/components/FindingContent";

/** Finding content fields are usually strings, but the engine can return a list
 * of steps or another JSON value. react-markdown throws on a non-string child,
 * which once blanked the whole app — these guard that path. */
describe("finding content coercion", () => {
  test("asMarkdown turns a list of steps into a bulleted list", () => {
    const out = asMarkdown(["First step", "Second step"]);
    expect(out).toBe("- First step\n- Second step");
  });

  test("asMarkdown keeps existing bullets and handles null", () => {
    expect(asMarkdown(["- already", "plain"])).toBe("- already\n- plain");
    expect(asMarkdown(null)).toBe("");
    expect(asMarkdown(undefined)).toBe("");
  });

  test("FindingMarkdown renders an array child without throwing", () => {
    const html = renderToStaticMarkup(
      createElement(FindingMarkdown, { children: ["Do A", "Do B"] as unknown as string }),
    );
    expect(html).toContain("Do A");
    expect(html).toContain("Do B");
    expect(html).toContain("<li>");
  });

  test("FindingMarkdown renders a plain string unchanged", () => {
    const html = renderToStaticMarkup(createElement(FindingMarkdown, { children: "Just text." }));
    expect(html).toContain("Just text.");
  });

  test("CodeSnippet renders an array source without throwing", () => {
    const html = renderToStaticMarkup(
      createElement(CodeSnippet, { source: ["line one", "line two"] as unknown as string }),
    );
    // Compare the visible text: once the highlighter has loaded (another test may load it first),
    // words are wrapped in token spans.
    const text = html.replace(/<[^>]+>/g, "");
    expect(text).toContain("line one");
    expect(text).toContain("line two");
  });
});
