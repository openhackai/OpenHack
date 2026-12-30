import { expect, test } from "bun:test";
import { scanPage } from "../web/src/scan-pagination";

test("scan pages show at most 50 rows and clamp a stale page after filtering", () => {
  const scans = Array.from({length: 101}, (_, index) => index + 1);
  expect(scanPage(scans, "1")).toMatchObject({page: 1, pages: 3, from: 1, to: 50, rows: scans.slice(0, 50)});
  expect(scanPage(scans, "2")).toMatchObject({page: 2, pages: 3, from: 51, to: 100, rows: scans.slice(50, 100)});
  expect(scanPage(scans, "3")).toMatchObject({page: 3, pages: 3, from: 101, to: 101, rows: [101]});
  expect(scanPage(scans.slice(0, 12), "3")).toMatchObject({page: 1, pages: 1, from: 1, to: 12});
  expect(scanPage([], "999")).toMatchObject({page: 1, pages: 1, from: 0, to: 0, rows: []});
});
