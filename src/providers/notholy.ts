import { z } from "zod";
import { NOTHOLY_BASE_URL, NOTHOLY_MCP_URL, type ProviderModel } from "../shared/providers";
import { MAX_LIST_BYTES, readJsonLimited } from "./bounded-json";

type Request = (url: string, init: RequestInit) => Promise<Response>;

const perMillion = z.coerce.number().nonnegative();
const catalogSchema = z.object({ data: z.array(z.object({
  id: z.string(), name: z.string().optional(), base_model: z.string().nullish(), status: z.string().optional(), default: z.boolean().optional(),
  capabilities: z.object({ tools: z.boolean().optional() }).passthrough().nullish(),
  pricing: z.object({ input: perMillion, cached_input: perMillion.nullish(), output: perMillion }).passthrough().nullish(),
}).passthrough()) });
export interface NotHolyModelInfo extends ProviderModel { prices?: { input: number; cachedInput: number; output: number } }

/**
 * NotHoly's public catalog (GET /v1/models), its default model first. Only active models that
 * take tools are kept: scans and pentests need them, and retired models stay listed for a while.
 */
export async function notHolyCatalog(request: Request = fetch, signal?: AbortSignal): Promise<NotHolyModelInfo[]> {
  const response = await request(`${NOTHOLY_BASE_URL}/models`, { redirect: "error", signal: signal ?? AbortSignal.timeout(20_000) });
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`NotHoly could not list models (HTTP ${response.status}).`); }
  const { data } = catalogSchema.parse(await readJsonLimited(response, MAX_LIST_BYTES));
  return data.filter(model => (model.status ?? "active") === "active" && model.capabilities?.tools !== false)
    .sort((a, b) => Number(!!b.default) - Number(!!a.default))
    .map(model => ({
      id: model.id, label: `${model.name ?? model.id}${model.base_model ? ` (${model.base_model})` : ""}`,
      ...(model.pricing ? { prices: { input: model.pricing.input, cachedInput: model.pricing.cached_input ?? model.pricing.input, output: model.pricing.output } } : {}),
    }));
}

/** A NotHoly model's prices (USD per million tokens); undefined when they cannot be read. */
export async function notHolyPrices(model: string): Promise<NotHolyModelInfo["prices"]> {
  return (await notHolyCatalog().catch(() => [])).find(item => item.id === model)?.prices;
}

/**
 * The Cybersecurity Knowledge Engine (CKE), NotHoly's security knowledge base. It is an MCP server
 * that takes the same key as the models, so it is offered only where a NotHoly model does the work:
 * a query goes to the provider that already has the conversation.
 */
export const ckeTools = [
  {
    name: "cke_search",
    description: "Search NotHoly's CKE, a security knowledge base: OWASP, MITRE ATT&CK/CWE/CAPEC, CVE records, advisories, payloads and tool references. Use it for technique, CVE and remediation details. Never put secrets or source code in the query.",
    args: z.object({ query: z.string().trim().min(1).max(200).describe("Free text, in English"), limit: z.number().int().min(1).max(10) }),
  },
  {
    name: "cke_read",
    description: "Read a CKE document, a few sections at a time.",
    args: z.object({ id: z.string().trim().min(1).max(200).describe("Document id from a cke_search hit"), from: z.number().int().min(0).describe("Section to start from; 0 for the beginning"), limit: z.number().int().min(1).max(10).describe("Sections to return") }),
  },
] as const;
export const isCkeTool = (name: string) => ckeTools.some(tool => tool.name === name);

const callSchema = z.object({
  result: z.object({ isError: z.boolean().optional(), content: z.array(z.object({ type: z.string(), text: z.string().optional() }).passthrough()) }).passthrough(),
});

/** One MCP `tools/call` over Streamable HTTP. The server keeps no session, so no handshake is needed. */
export async function callCke(key: string, name: string, args: Record<string, unknown>, signal: AbortSignal, request: Request = fetch): Promise<string> {
  const response = await request(NOTHOLY_MCP_URL, {
    method: "POST", redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`The CKE did not answer (HTTP ${response.status}).`); }
  const parsed = callSchema.safeParse(await readJsonLimited(response, MAX_LIST_BYTES, "The CKE"));
  if (!parsed.success) throw new Error("The CKE returned an invalid response.");
  const text = parsed.data.result.content.map(part => part.text ?? "").join("\n").slice(0, 40_000);
  if (parsed.data.result.isError) throw new Error(text || "The CKE could not answer.");
  return text;
}
