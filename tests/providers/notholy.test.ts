import { expect, test } from "bun:test";
import { KeyRejectedError, listProviderModels } from "../../src/providers/models";
import { callCke, notHolyCatalog } from "../../src/providers/notholy";

const model = (id: string, extra: Record<string, unknown> = {}) => ({
  id, name: id.toUpperCase(), status: "active", capabilities: { tools: true }, pricing: { input: "0.140000", cached_input: "0.024000", output: "0.520000" }, ...extra,
});
const catalog = { data: [
  model("large", { base_model: "Open Model Abliterated" }), model("retired", { status: "deprecated" }), model("no-tools", { capabilities: { tools: false } }), model("standard", { default: true }),
] };

test("NotHoly lists its active tool-calling models, default first, with their prices", async () => {
  const models = await notHolyCatalog(async () => Response.json(catalog));
  expect(models.map(({ id, label }) => ({ id, label }))).toEqual([{ id: "standard", label: "STANDARD" }, { id: "large", label: "LARGE (Open Model Abliterated)" }]);
  expect(models[0]!.prices).toEqual({ input: 0.14, cachedInput: 0.024, output: 0.52 });
});

test("a NotHoly key is checked on its own, since the model list is public", async () => {
  const seen: string[] = [];
  const request = (status: number) => async (url: string, init: RequestInit) => {
    seen.push(`${url} ${new Headers(init.headers).get("authorization")}`);
    return url.endsWith("/credits") ? Response.json({}, { status }) : Response.json(catalog);
  };
  expect(await listProviderModels("notholy", { key: "good", request: request(200) })).toEqual([{ id: "standard", label: "STANDARD" }, { id: "large", label: "LARGE (Open Model Abliterated)" }]);
  expect(seen).toEqual(["https://api.notholy.com/v1/credits Bearer good", "https://api.notholy.com/v1/models null"]);
  await expect(listProviderModels("notholy", { key: "bad", request: request(401) })).rejects.toBeInstanceOf(KeyRejectedError);
});

test("a CKE call is one MCP tools/call with the key, and errors never echo the response", async () => {
  const signal = new AbortController().signal;
  const answer = await callCke("key", "cke_search", { query: "ssrf", limit: 3 }, signal, async (url, init) => {
    expect(url).toBe("https://api.notholy.com/mcp");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer key");
    expect(JSON.parse(String(init.body))).toMatchObject({ method: "tools/call", params: { name: "cke_search", arguments: { query: "ssrf", limit: 3 } } });
    return Response.json({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "a hit" }] } });
  });
  expect(answer).toBe("a hit");
  await expect(callCke("key", "cke_read", {}, signal, async () => Response.json({ result: { isError: true, content: [{ type: "text", text: "document not found" }] } }))).rejects.toThrow("document not found");
  await expect(callCke("key", "cke_read", {}, signal, async () => new Response("secret", { status: 500 }))).rejects.toThrow("The CKE did not answer (HTTP 500).");
  await expect(callCke("key", "cke_read", {}, signal, async () => Response.json({ error: { code: -32029 } }))).rejects.toThrow("The CKE returned an invalid response.");
});
