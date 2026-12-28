import { expect, test } from "bun:test";
import { z } from "zod";
import { ChatCompletionsClient, endpointRequest, jsonFromText } from "../../src/providers/chat-completions";
import { providerHttpError, ProviderBillingSetupError, ProviderCreditError, RateLimitError, ProviderStopError } from "../../src/providers/cli-protocol";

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

test("OpenCode Go keeps one session across requests and starts a new one for each run", async () => {
  const headers: Headers[] = [];
  const client = new ChatCompletionsClient("key", "tool-chat", "https://opencode.ai/inference/go/openai/v1", "OpenCode Go", async (url, init) => {
    expect(url).toBe("https://opencode.ai/inference/go/openai/v1/chat/completions");
    headers.push(new Headers(init.headers));
    return headers.length === 1 ? toolCall("c1") : reply({ content: '{"verdict":"safe"}' });
  });
  expect(await client.run(agent().options)).toEqual({ verdict: "safe" });
  expect(await client.run(agent().options)).toEqual({ verdict: "safe" });
  const sessions = headers.map(header => header.get("x-opencode-session"));
  expect(sessions[0]).toMatch(/^ses_[0-9a-f-]+$/);
  expect(sessions[1]).toBe(sessions[0]);
  expect(sessions[2]).not.toBe(sessions[0]);
  expect(headers.every(header => header.get("user-agent")?.startsWith("OpenHack/"))).toBe(true);
});

test("OpenCode Go keeps its session when correcting a malformed answer", async () => {
  const sessions: (string | null)[] = [];
  const replies = [reply({ content: '{"wrapped":{"verdict":"safe"}}' }), reply({ content: '{"verdict":"safe"}' })];
  const client = new ChatCompletionsClient("key", "tool-chat", "https://opencode.ai/inference/go/openai/v1", "OpenCode Go", async (_url, init) => {
    sessions.push(new Headers(init.headers).get("x-opencode-session"));
    return replies.shift()!;
  });
  expect(await client.run(agent().options)).toEqual({ verdict: "safe" });
  expect(sessions).toHaveLength(2);
  expect(sessions[0]).toMatch(/^ses_/);
  expect(sessions[1]).toBe(sessions[0]);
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

test("Cerebras sends tools with a prompt schema without combining response_format", async () => {
  const bodies: Record<string, any>[] = [];
  const client = new ChatCompletionsClient("key", "gpt-oss-120b", "https://api.cerebras.ai/v1", "Cerebras", async (_url, init) => {
    bodies.push(JSON.parse(String(init.body)));
    return reply({content: '{"verdict":"fixed"}'});
  });
  expect(await client.run(agent().options)).toEqual({verdict: "fixed"});
  expect(bodies[0]?.tools).toHaveLength(4);
  expect(bodies[0]?.response_format).toBeUndefined();
  expect(bodies[0]?.messages.at(-1).content).toContain("JSON schema");
});

test("two in-flight structured-output refusals both retry with prompt schemas", async () => {
  let arrivals = 0;
  let release!: () => void;
  const bothSent = new Promise<void>(resolve => { release = resolve; });
  const bodies: Record<string, any>[] = [];
  const client = new ChatCompletionsClient("key", "model-x", "https://gateway.test/v1", "Gateway", async (_url, init) => {
    const body = JSON.parse(String(init.body));
    bodies.push(body);
    if (body.response_format) {
      if (++arrivals === 2) release();
      await bothSent;
      return new Response("{}", {status: 400});
    }
    return reply({content: '{"verdict":"fixed"}'});
  });
  expect(await Promise.all([client.run(agent().options), client.run(agent().options)])).toEqual([{verdict: "fixed"}, {verdict: "fixed"}]);
  expect(bodies.filter(body => body.response_format)).toHaveLength(2);
  expect(bodies.filter(body => !body.response_format)).toHaveLength(2);
});

test("a model that wraps its answer corrects the schema before the scan fails", async () => {
  const bodies: any[] = [];
  const replies = [reply({ content: '{"project_model":{"verdict":"safe"}}' }), reply({ content: '{"verdict":"safe"}' })];
  const client = new ChatCompletionsClient("key", "model-x", "https://gateway.test/v1", "Gateway", async (_url, init) => {
    bodies.push(JSON.parse(String(init.body)));
    return replies.shift()!;
  });
  const run = agent();
  expect(await client.run(run.options)).toEqual({ verdict: "safe" });
  expect(bodies).toHaveLength(2);
  expect(bodies[1].tool_choice).toBe("none");
  expect(bodies[1].messages.at(-1).content).toContain("do not wrap it in another property");
  expect(run.usage).toHaveLength(2);
});

test("provider errors never echo the response body", async () => {
  const client = new ChatCompletionsClient("key", "model-x", "https://gateway.test/v1", "Gateway", async () => new Response("secret source text", { status: 401 }));
  await expect(client.run(agent().options)).rejects.toThrow(/^Gateway HTTP 401\. The API key was rejected\. Check it in Settings\.$/);
});

test("HTTP failures distinguish temporary limits, funds, and unaffordable requests without leaking provider text", async () => {
  const secret = "private source or credential";
  const ambiguous = await providerHttpError(new Response(JSON.stringify({error: {message: secret}}), {status: 402, headers: {"retry-after": "17"}}), "Gateway");
  expect(ambiguous).toBeInstanceOf(RateLimitError);
  expect((ambiguous as RateLimitError).reason).toBe("payment_check");
  expect((ambiguous as RateLimitError).retryAfterMs).toBe(17000);
  const funds = await providerHttpError(new Response(JSON.stringify({error: {reason: "insufficient_balance", message: secret}}), {status: 402}), "Gateway");
  expect(funds).toBeInstanceOf(ProviderCreditError);
  expect(funds.message).toContain("out of credits");
  const anthropicFunds = await providerHttpError(Response.json({error: {type: "invalid_request_error", message: `Your credit balance is too low to access the Anthropic API. ${secret}`}}, {status: 400}), "Anthropic");
  expect(anthropicFunds).toBeInstanceOf(ProviderCreditError);
  expect(anthropicFunds.message).not.toContain(secret);
  const openRouterFunds = await providerHttpError(Response.json({error: {code: 402, message: `Insufficient credits. ${secret}`}}, {status: 402}), "OpenRouter");
  expect(openRouterFunds).toBeInstanceOf(ProviderCreditError);
  expect(openRouterFunds.message).not.toContain(secret);
  const ceiling = await providerHttpError(new Response(JSON.stringify({error: {message: `This request requires more credits, or fewer max_tokens. ${secret}`}}), {status: 402}), "Gateway");
  expect(ceiling).toBeInstanceOf(ProviderCreditError);
  expect(ceiling.message).toContain("available credits cannot cover");
  const throttle = await providerHttpError(new Response(JSON.stringify({error: {metadata: {reason: "in_flight_budget_exhausted"}, message: secret}}), {status: 402}), "Gateway");
  expect(throttle).toBeInstanceOf(RateLimitError);
  expect((throttle as RateLimitError).reason).toBe("in_flight");
  const spend = await providerHttpError(new Response(JSON.stringify({error: {reason: "monthly_spend_limit_exceeded", message: secret}}), {status: 402}), "Gateway");
  expect(spend).toBeInstanceOf(ProviderStopError);
  expect(spend.message).toContain("spending limit");
  const plan = await providerHttpError(new Response(JSON.stringify({error: {reason: "paid_plan_required", message: secret}}), {status: 402}), "Gateway");
  expect(plan).toBeInstanceOf(ProviderStopError);
  expect(plan.message).toContain("paid plan");
  const suspended = await providerHttpError(new Response(JSON.stringify({error: {code: "PRECONDITION_FAILED", message: `Account suspended after reaching its spending limit. ${secret}`}}), {status: 412}), "Fireworks AI");
  expect(suspended).toBeInstanceOf(ProviderStopError);
  expect(suspended.message).toContain("Check available credits");
  expect(suspended.message).toContain("spending limit");
  const other412 = await providerHttpError(new Response(JSON.stringify({error: {message: secret}}), {status: 412}), "Gateway");
  expect(other412).toBeInstanceOf(ProviderStopError);
  expect(other412.message).toContain("account status and billing");
  for (const error of [ambiguous, funds, anthropicFunds, openRouterFunds, ceiling, throttle, spend, plan, suspended, other412]) expect(error.message).not.toContain(secret);
});

test("documented provider billing codes stop while temporary limits remain retryable", async () => {
  const error = async (status: number, detail: unknown, endpoint: string) => providerHttpError(Response.json({error: detail}, {status}), "Provider", endpoint);
  const stopped = async (status: number, detail: unknown, endpoint: string, reason: string) => {
    const result = await error(status, detail, endpoint);
    expect(result).toBeInstanceOf(ProviderStopError);
    expect(result.message).toContain(reason);
  };
  await stopped(429, {code: "credit_balance_exhausted"}, "https://api.openai.com/v1", "out of credits");
  await stopped(429, {code: "insufficient_quota"}, "https://api.openai.com/v1", "billing or usage quota");
  await stopped(429, {code: "project_spend_limit_exceeded"}, "https://api.openai.com/v1", "spending limit");
  await stopped(402, {type: "billing_error"}, "https://api.anthropic.com/v1", "billing or usage quota");
  await stopped(402, {code: "2308", type: "billing_wallet_depleted"}, "https://api.mistral.ai/v1", "out of credits");
  await stopped(402, {code: "2313"}, "https://api.mistral.ai/v1", "spending limit");
  await stopped(402, {code: 2306, message: "private source or credential"}, "https://api.mistral.ai/v1", "paid plan or pay-as-you-go");
  expect(await error(402, {code: 402, message: "unspecified"}, "https://api.mistral.ai/v1")).toBeInstanceOf(RateLimitError);
  const noApiBudget = await error(402, {code: "2314", type: "billing_no_api_budget_configured", message: "private source or credential"}, "https://api.mistral.ai/v1");
  expect(noApiBudget).toBeInstanceOf(ProviderBillingSetupError);
  expect(noApiBudget.message).toContain("no API budget configured");
  expect(noApiBudget.message).not.toContain("private source or credential");
  for (const endpoint of ["https://api.together.xyz/v1", "https://api.fireworks.ai/inference/v1", "https://api.deepseek.com/v1", "https://api.morphllm.com/v1", "https://api.cerebras.ai/v1", "https://us-api.together.ai/v1"]) {
    const ambiguous = await error(402, {code: 402, message: "unspecified"}, endpoint);
    expect(ambiguous).toBeInstanceOf(RateLimitError);
    expect((ambiguous as RateLimitError).reason).toBe("payment_check");
  }
  await stopped(402, {metadata: {limit_source: "openrouter_credits"}}, "https://openrouter.ai/api/v1", "credits cannot cover");
  await stopped(402, {metadata: {limit_source: "openrouter_key_limit"}}, "https://openrouter.ai/api/v1", "spending limit");
  await stopped(402, {metadata: {reason: "weight_exceeds_budget"}}, "https://openrouter.ai/api/v1", "available credits cannot cover");
  const temporary = await error(429, {code: "rate_limit_exceeded"}, "https://api.openai.com/v1");
  expect(temporary).toBeInstanceOf(RateLimitError);
  const inFlight = await error(402, {metadata: {reason: "in_flight_budget_exhausted"}}, "https://openrouter.ai/api/v1");
  expect(inFlight).toBeInstanceOf(RateLimitError);
  expect((inFlight as RateLimitError).reason).toBe("in_flight");
  expect(await error(402, {message: "unspecified"}, "https://openrouter.ai/api/v1")).toBeInstanceOf(RateLimitError);
});

test("a compatible endpoint does not retry a billing 429 as a rate limit", async () => {
  let calls = 0;
  const client = new ChatCompletionsClient("key", "model-x", "https://api.openai.com/v1", "OpenAI", async () => {
    calls++;
    return Response.json({error: {code: "organization_spend_limit_exceeded", message: "private provider data"}}, {status: 429});
  });
  await expect(client.run(agent().options)).rejects.toThrow("spending limit");
  expect(calls).toBe(1);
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
