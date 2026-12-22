import { expect, test } from "bun:test";
import { z } from "zod";
import { ChatCompletionsClient, endpointRequest, jsonFromText } from "../../src/providers/chat-completions";
import { RateLimitError } from "../../src/providers/cli-protocol";

const reply = (message: Record<string, unknown>) => new Response(JSON.stringify({
  choices: [{ finish_reason: "stop", message }], usage: { prompt_tokens: 10, completion_tokens: 2, prompt_tokens_details: { cached_tokens: 4 } },
}), { headers: { "Content-Type": "application/json" } });

function agent(name = "Reviewer") {
  const tools: string[] = [];
  const usage: number[][] = [];
  return {
    tools, usage,
    options: {
      name, prompt: "Review it.", schema: z.object({ verdict: z.string() }), signal: new AbortController().signal, steps: 3,
      onTool: (tool: string) => { tools.push(tool); return { ok: true }; },
      onUsage: (input: number, output: number, cached?: number) => { usage.push([input, output, cached ?? 0]); },
      onEvent: () => {},
    },
  };
}

test("tool calls run and the final JSON is parsed, with usage reported", async () => {
  const bodies: any[] = [];
  const replies = [
    reply({ content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "read_file", arguments: JSON.stringify({ path: "a.ts", start: 1 }) } }] }),
    reply({ content: "```json\n{\"verdict\": \"safe\"}\n```" }),
  ];
  const client = new ChatCompletionsClient("key", "model-x", "https://gateway.test/v1", "Gateway", async (_url, init) => { bodies.push(JSON.parse(String(init.body))); return replies.shift()!; });
  const run = agent();
  expect(await client.run(run.options)).toEqual({ verdict: "safe" });
  expect(run.tools).toEqual(["read_file"]);
  expect(run.usage[0]).toEqual([10, 2, 4]);
  expect(bodies[0].tools[0].function.name).toBeTruthy();
  expect(bodies[0].response_format.type).toBe("json_schema");
  expect(bodies[1].messages.at(-1)).toMatchObject({ role: "tool", tool_call_id: "c1" });
});

const toolCall = (id: string) => reply({ content: null, tool_calls: [{ id, type: "function", function: { name: "read_file", arguments: JSON.stringify({ path: "a.ts", start: 1 }) } }] });

test("an answer on the final no-tools step is a completed review, not a tool-limit stop", async () => {
  const bodies: any[] = [];
  // steps: 3 → three tool rounds, then the final step with tools off.
  const replies = [toolCall("c1"), toolCall("c2"), toolCall("c3"), reply({ content: "{\"verdict\": \"validated\"}" })];
  const client = new ChatCompletionsClient("key", "model-x", "https://gateway.test/v1", "Gateway", async (_url, init) => { bodies.push(JSON.parse(String(init.body))); return replies.shift()!; });
  const run = agent();
  const reasons: string[] = [];
  expect(await client.run({ ...run.options, onFinish: (reason: string) => reasons.push(reason) })).toEqual({ verdict: "validated" });
  expect(bodies.at(-1).tool_choice).toBe("none");
  expect(reasons).toEqual(["completed"]);
});

test("asking for tools on the final step is a tool-limit stop", async () => {
  const replies = [toolCall("c1"), toolCall("c2"), toolCall("c3"), toolCall("c4")];
  const client = new ChatCompletionsClient("key", "model-x", "https://gateway.test/v1", "Gateway", async () => replies.shift()!);
  const run = agent();
  const reasons: string[] = [];
  await expect(client.run({ ...run.options, onFinish: (reason: string) => reasons.push(reason) })).rejects.toThrow("tool budget");
  expect(reasons).toEqual(["tool_limit"]);
  expect(run.tools).toHaveLength(3);
});

test("an endpoint without structured output gets the schema in the prompt instead", async () => {
  const bodies: any[] = [];
  const replies = [new Response("{}", { status: 400 }), reply({ content: "{\"verdict\": \"fixed\"}" })];
  const client = new ChatCompletionsClient("key", "model-x", "https://gateway.test/v1", "Gateway", async (_url, init) => { bodies.push(JSON.parse(String(init.body))); return replies.shift()!; });
  expect(await client.run(agent().options)).toEqual({ verdict: "fixed" });
  expect(bodies[1].response_format).toBeUndefined();
  expect(bodies[1].messages.at(-1).content).toContain("JSON schema");
});

test("provider errors never echo the response body", async () => {
  const client = new ChatCompletionsClient("key", "model-x", "https://gateway.test/v1", "Gateway", async () => new Response("secret source text", { status: 401 }));
  await expect(client.run(agent().options)).rejects.toThrow(/^Gateway HTTP 401\. Check the API key\.$/);
});

test("keys go where the endpoint wants them", async () => {
  const seen: Headers[] = [];
  const capture = async (_url: string, init: RequestInit) => { seen.push(new Headers(init.headers)); return new Response("{}"); };
  await endpointRequest({ auth: "header", header: "api-key" }, capture)("https://x.test", { headers: { Authorization: "Bearer abc" } });
  await endpointRequest({ auth: "none", header: "" }, capture)("https://x.test", { headers: { Authorization: "Bearer abc" } });
  expect(seen[0]!.get("api-key")).toBe("abc");
  expect(seen[0]!.get("authorization")).toBeNull();
  expect(seen[1]!.get("authorization")).toBeNull();
  expect(jsonFromText("Here you go: {\"a\": 1} thanks")).toEqual({ a: 1 });
});

test("a chat agent gets its own tools, its own system prompt and a plain Markdown answer", async () => {
  const { createToolSet } = await import("../../src/harnesses/code-scanning/tools");
  const bodies: any[] = [];
  const markdown = "## Posture\n\n- **2 critical** findings\n\n| Project | Open |\n|---|---|\n| app | 4 |";
  const replies = [
    reply({ content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "get_overview", arguments: "{}" } }] }),
    reply({ content: markdown }),
  ];
  const client = new ChatCompletionsClient("key", "model-x", "https://gateway.test/v1", "Gateway", async (_url, init) => { bodies.push(JSON.parse(String(init.body))); return replies.shift()!; });
  const run = agent("OpenHack chat");
  const tools = createToolSet([{ name: "get_overview", description: "Overview.", args: z.object({}) }]);
  const result = await client.run({ ...run.options, schema: z.object({ answer: z.string() }), system: "You are the OpenHack Assistant.", tools, textResult: text => ({ answer: text }) });
  expect(result).toEqual({ answer: markdown });
  expect(run.tools).toEqual(["get_overview"]);
  expect(bodies[0].messages[0]).toEqual({ role: "system", content: "You are the OpenHack Assistant." });
  expect(bodies[0].tools.map((tool: any) => tool.function.name)).toEqual(["get_overview"]);
  expect(bodies[0].response_format).toBeUndefined();
  expect(bodies[0].messages[1].content).toContain("then write your answer");
  expect(bodies[0].messages[1].content).not.toContain("source objectives");
});

test("a cut-off answer is asked for again with a larger allowance before the pass fails", async () => {
  const cut = () => new Response(JSON.stringify({ choices: [{ finish_reason: "length", message: { content: "" } }], usage: { prompt_tokens: 10, completion_tokens: 10000 } }), { headers: { "Content-Type": "application/json" } });
  const bodies: any[] = [];
  const replies = [cut(), reply({ content: "{\"verdict\": \"safe\"}" })];
  const client = new ChatCompletionsClient("key", "model-x", "https://gateway.test/v1", "Gateway", async (_url, init) => { bodies.push(JSON.parse(String(init.body))); return replies.shift()!; });
  expect(await client.run(agent().options)).toEqual({ verdict: "safe" });
  expect(bodies.map(body => body.max_tokens)).toEqual([10000, 32000]);
  // Cut off twice: the pass fails as before.
  const twice = [cut(), cut()];
  const stubborn = new ChatCompletionsClient("key", "model-x", "https://gateway.test/v1", "Gateway", async () => twice.shift()!);
  await expect(stubborn.run(agent().options)).rejects.toThrow("stopped before completing this pass");
});

test("an in-flight / concurrency cap (402 or 403 with a throttle reason) becomes a retryable RateLimitError carrying Retry-After", async () => {
  // OpenRouter reports its in-flight budget cap as a 402 with the reason buried in the body, and a Retry-After header.
  const body = JSON.stringify({ error: { code: 402, message: "secret source or account text", metadata: { reason: "in_flight_budget_exhausted" } } });
  const client = new ChatCompletionsClient("key", "model-x", "https://openrouter.ai/api/v1", "OpenRouter",
    async () => new Response(body, { status: 402, headers: { "retry-after": "120", "content-type": "application/json" } }));
  const error = await client.run(agent().options).then(() => null, e => e);
  expect(error).toBeInstanceOf(RateLimitError);
  expect((error as RateLimitError).retryAfterMs).toBe(120_000);
  // The provider's body text is never echoed.
  expect((error as Error).message).not.toContain("secret source");
});

test("a 429 that survives the client's own retries surfaces as a RateLimitError, not a generic failure", async () => {
  // 429 on every attempt: the client's short internal retry is exhausted, then it is raised as a rate limit to back off.
  const client = new ChatCompletionsClient("key", "model-x", "https://gateway.test/v1", "Gateway",
    async () => new Response(JSON.stringify({ error: { code: 429 } }), { status: 429, headers: { "content-type": "application/json" } }));
  await expect(client.run(agent().options)).rejects.toBeInstanceOf(RateLimitError);
});

test("a positively reported out-of-funds (an allowlisted empty-balance reason) fails with a clear add-balance message, not a rate limit", async () => {
  // The only thing that ends a scan here: the provider positively says the account has no funds.
  const client = new ChatCompletionsClient("key", "model-x", "https://opencode.ai/inference/openai/v1", "OpenCode",
    async () => new Response(JSON.stringify({ error: { message: "Your balance is empty.", metadata: { reason: "insufficient_credits" } } }), { status: 402, headers: { "content-type": "application/json" } }));
  const error = await client.run(agent().options).then(() => null, e => e);
  expect(error).not.toBeInstanceOf(RateLimitError);
  expect((error as Error).message).toMatch(/out of funds or credits.*Add balance/i);
  // Still never echoes the provider's body text.
  expect((error as Error).message).not.toContain("balance is empty");
});

test("a bare 402 with no reason is treated as a retryable throttle, never a false out-of-funds failure", async () => {
  // OpenRouter sometimes returns the in-flight cap as a bare 402 mid-burst; it must retry, not fail the scan.
  const client = new ChatCompletionsClient("key", "model-x", "https://openrouter.ai/api/v1", "OpenRouter",
    async () => new Response(JSON.stringify({ error: { code: 402, message: "exceeds your in-flight budget" } }), { status: 402, headers: { "content-type": "application/json" } }));
  await expect(client.run(agent().options)).rejects.toBeInstanceOf(RateLimitError);
});
