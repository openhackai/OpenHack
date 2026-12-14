import { expect, test } from "bun:test";
import { z } from "zod";
import { ChatCompletionsClient, endpointRequest, jsonFromText } from "../../src/providers/chat-completions";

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
