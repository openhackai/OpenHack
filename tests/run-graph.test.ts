import { describe, expect, test } from "bun:test";
import type { AttackPath, PentestEvent } from "../src/shared/pentest";
import { graphFromEvents, layout, pathsOnly, placePaths, withOutcomes } from "../web/src/pages/pentests/RunGraph";

const node = (id: string, kind: string, label: string, data: Record<string, unknown>): PentestEvent => ({ at: "", event: "graph", op: "node", id, kind, label, data });
const route = (path: string, probes = 1): PentestEvent => node(`route:${path}`, "asset", path, { asset: "route", probes });
const finding = (id: string, data: Record<string, unknown>, ...paths: string[]): PentestEvent[] => [
  node(`finding:${id}`, "finding", id, data),
  ...paths.map((path) => ({ at: "", event: "graph", op: "edge", source: `finding:${id}`, target: `route:${path}`, kind: "on" })),
];
const draw = (events: PentestEvent[], toggled = new Set<string>()) =>
  layout(graphFromEvents([node("goal:target", "goal", "https://shop.example", {}), ...events]), false, toggled);

describe("run graph layout", () => {
  test("a route's ticks are its open findings, worst first, without rejected and merged ones", () => {
    const { nodes } = draw([
      route("/a"),
      ...finding("candidate", { status: "candidate" }, "/a"),
      ...finding("low", { status: "validated", severity: "low" }, "/a"),
      ...finding("critical", { status: "validated", severity: "critical" }, "/a"),
      ...finding("rejected", { status: "rejected", severity: "critical" }, "/a"),
      ...finding("merged", { status: "merged", severity: "high" }, "/a"),
    ]);
    expect(nodes.find((item) => item.id === "route:/a")!.data.ticks).toEqual(["critical", "low", ""]);
  });

  test("a collapsed group counts a finding on several of its routes once", () => {
    const paths = Array.from({ length: 11 }, (_, index) => `/assets/f${index}`);
    const { nodes, edges } = draw([...paths.map((path) => route(path)), ...finding("listing", { status: "validated", severity: "low" }, paths[0]!, paths[1]!)]);
    const group = nodes.find((item) => item.data.path === "/assets")!;
    expect(group.data.collapsed).toBe(true);
    expect(group.data.ticks).toEqual(["low"]);
    expect(edges.filter((edge) => edge.type === "wire")).toHaveLength(1);
  });

  test("findings never overlap, stay beside the tree when they fit, and start at its top when they do not", () => {
    const centers = (events: PentestEvent[]) => {
      const { nodes } = draw(events);
      return { routes: nodes.filter((item) => item.type === "route").map((item) => item.position.y + 14), findings: nodes.filter((item) => item.type === "finding").map((item) => item.position.y + 27) };
    };
    const routes = Array.from({ length: 10 }, (_, index) => route(`/r${index}`));
    const few = centers([...routes, ...finding("one", {}, "/r9"), ...finding("two", {}, "/r9")]);
    expect(few.findings).toEqual([few.routes[9]! - 60, few.routes[9]!]);
    const many = centers([...routes, ...Array.from({ length: 20 }, (_, index) => finding(`f${index}`, {}, "/r9")).flat()]);
    expect(many.findings).toEqual(Array.from({ length: 20 }, (_, index) => many.routes[0]! + index * 60));
  });

  test("the worst findings' wires are drawn last, on top", () => {
    const { edges } = draw([
      route("/a"),
      ...finding("critical", { status: "validated", severity: "critical" }, "/a"),
      ...finding("rejected", { status: "rejected", severity: "critical" }, "/a"),
      ...finding("candidate", { status: "candidate" }, "/a"),
    ]);
    expect(edges.filter((edge) => edge.type === "wire").map((edge) => edge.source)).toEqual(["finding:rejected", "finding:candidate", "finding:critical"]);
  });
});

const attackPath = (...titles: string[]): AttackPath => ({
  outcome: `Reached by ${titles.join(", ")}`,
  steps: titles.map((title) => ({ finding: title, title, endpoint: "", severity: "high", gives: "access", role: "main" as const })),
  links: titles.slice(1).map((source, index) => ({ from: index, to: index + 1, quote: "", source, tested: true })),
});

describe("run graph of a resumed run", () => {
  const resumed: PentestEvent = { at: "", event: "phase", text: "resumed: continuing this run from where it stopped" };
  test("a later part's finding ids do not replace the earlier part's findings", () => {
    const graph = graphFromEvents([route("/a"), route("/b"), ...finding("c1", { status: "validated" }, "/a"), resumed,
      node("finding:c1", "finding", "another", { status: "candidate" }),
      { at: "", event: "graph", op: "edge", source: "finding:c1", target: "route:/b", kind: "on" },
      { at: "", event: "graph", op: "update", id: "finding:c1", data: { status: "uncertain" } }]);
    const found = [...graph.nodes.values()].filter((item) => item.kind === "finding");
    expect(found.map((item) => [item.label, item.data.status])).toEqual([["c1", "validated"], ["another", "uncertain"]]);
    expect(graph.edges.map((edge) => [edge.source, edge.target])).toEqual([["finding:c1", "route:/a"], [found[1]!.id, "route:/b"]]);
  });
  test("a finding reported again stays one finding, with its latest status", () => {
    const graph = graphFromEvents([node("finding:c1", "finding", "same", { status: "candidate" }), resumed, node("finding:c7", "finding", "same", { status: "validated" })]);
    expect([...graph.nodes.values()].map((item) => [item.id, item.data.status])).toEqual([["finding:c1", "validated"]]);
  });
});

test("a finding whose endpoint is a full URL is linked to its known routes", () => {
  const graph = graphFromEvents([route("/api/orders/{id}"), route("/api/me"), node("finding:c1", "finding", "x", { endpoint: "GET https://shop.example/api/orders/12?x=1; PUT https://shop.example/api/me (with a token), GET https://shop.example/unknown" })]);
  expect(graph.edges.map((edge) => edge.target)).toEqual(["route:/api/orders/{id}", "route:/api/me"]);
});

describe("attack paths on the graph", () => {
  const graph = graphFromEvents([route("/a"), route("/b"), ...["one", "two", "three"].flatMap((id) => finding(id, { status: "validated" }, "/a")), ...finding("other", {}, "/b")]);
  test("a path is placed only when all its findings are on the graph", () => {
    expect(placePaths(graph, [attackPath("two", "one"), attackPath("one", "gone")]).map((path) => path.findings)).toEqual([["finding:two", "finding:one"]]);
  });
  test("only their findings and routes are shown, in step order, ending in an outcome", () => {
    const paths = placePaths(graph, [attackPath("three", "one", "two")]);
    const { nodes, edges } = withOutcomes(layout(pathsOnly(graph, paths), false, new Set(), true), paths);
    expect(nodes.filter((item) => item.type === "finding").sort((a, b) => a.position.y - b.position.y).map((item) => item.id)).toEqual(["finding:three", "finding:one", "finding:two"]);
    expect(nodes.filter((item) => item.type === "route").map((item) => item.id)).toEqual(["route:/a"]);
    expect(edges.filter((edge) => edge.type === "step" || edge.type === "reach").map((edge) => [edge.source, edge.target]))
      .toEqual([["finding:three", "finding:one"], ["finding:one", "finding:two"], ["finding:two", "path:0"]]);
  });
});
