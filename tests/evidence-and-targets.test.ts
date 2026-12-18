import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { Evidence, inlineJson } from "../web/src/components/FindingContent";
import { splitTargets } from "../web/src/pages/pentests/NewPentest";

const shown = (source: string) => {
  const html = renderToStaticMarkup(createElement(Evidence, { heading: "Request", source }));
  // The text a reader sees, tags removed and entities decoded.
  return html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
};

test("evidence shows backticks exactly as the target received them", () => {
  const payload = "The name field was set to $(id) and `whoami` ran on the server.";
  expect(shown(payload)).toContain("`whoami`");
  expect(shown(payload)).not.toContain("'whoami'");
  // JSON with a backtick inside keeps it, still shown as code.
  const json = 'The server answered {"template": "`${7*7}`"} after the request.';
  expect(shown(json)).toContain('{"template": "`${7*7}`"}');
  expect(inlineJson('a {"x": "`"} b')).toBe('a ``{"x": "`"}`` b');
});

test("a URL's own commas stay part of the URL; commas between targets still separate them", () => {
  expect(splitTargets("https://app.example.com/api/items?ids=1,2")).toEqual(["https://app.example.com/api/items?ids=1,2"]);
  expect(splitTargets("app.example.com, api.example.com,https://admin.example.com/x?a=1,2\nlocalhost:3000"))
    .toEqual(["app.example.com", "api.example.com", "https://admin.example.com/x?a=1,2", "localhost:3000"]);
});
