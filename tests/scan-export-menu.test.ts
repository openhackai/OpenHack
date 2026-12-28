import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ScanExportMenu, downloadExport } from "../web/src/components/ScanExportMenu";
import { ScanRowMenu } from "../web/src/components/ScanRowMenu";
import type { Report } from "../src/shared/contracts";

const filter = { status: "all", project: "all", q: "" } as const;
const trigger = (html: string) => html.match(/<button[^>]*>/)?.[0] ?? "";

/** The menus' popups render in a portal, which static markup leaves out: these cover the triggers and the download link. */
describe("scan export menus", () => {
  test("Export is disabled while no scan matches the filters", () => {
    const button = trigger(renderToStaticMarkup(createElement(ScanExportMenu, { filter, count: 0 })));
    expect(button).toContain("aria-label=\"Export 0 scans\"");
    expect(button).toMatch(/\sdisabled=""/);
  });

  test("Export is enabled and says how many scans it downloads", () => {
    const one = trigger(renderToStaticMarkup(createElement(ScanExportMenu, { filter, count: 1 })));
    expect(one).toContain("aria-label=\"Export 1 scan\"");
    expect(one).not.toMatch(/\sdisabled=""/);
    expect(trigger(renderToStaticMarkup(createElement(ScanExportMenu, { filter, count: 4 })))).toContain("aria-label=\"Export 4 scans\"");
  });

  test("a scan row's menu names its project", () => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", { configurable: true, value: { location: { origin: "http://127.0.0.1", pathname: "/" } } });
    try {
      const html = renderToStaticMarkup(createElement(ScanRowMenu, { scan: { id: "scan-a", project: "alpha", state: "complete" } as Report, href: "#/scans/scan-a", onRerun: () => {} }));
      expect(trigger(html)).toContain("aria-label=\"Actions for scan of alpha\"");
    } finally {
      if (previous) Object.defineProperty(globalThis, "window", previous);
      else Reflect.deleteProperty(globalThis, "window");
    }
  });

  test("a download clicks a temporary link to the export path and removes it", () => {
    const calls: string[] = [];
    const link = { href: "", download: undefined as string | undefined, rel: "", click: () => calls.push(`click ${link.href}`), remove: () => calls.push("remove") };
    const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
    Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: () => link, body: { append: () => calls.push("append") } } });
    try {
      downloadExport("/api/scans/export?format=csv");
    } finally {
      if (previous) Object.defineProperty(globalThis, "document", previous);
      else Reflect.deleteProperty(globalThis, "document");
    }
    expect(calls).toEqual(["append", "click /api/scans/export?format=csv", "remove"]);
    // An empty download attribute keeps the name the server sends.
    expect(link.download).toBe("");
  });
});
