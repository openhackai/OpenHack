import { expect, test } from "bun:test";
import { readJsonLimited, ResponseTooLargeError } from "../src/providers/bounded-json";

test("a response body over the limit is refused before it is buffered", async () => {
  expect(await readJsonLimited(Response.json({ ok: true }), 1024)).toEqual({ ok: true });
  // Declared too large.
  await expect(readJsonLimited(new Response("{}", { headers: { "content-length": "999999" } }), 1024)).rejects.toBeInstanceOf(ResponseTooLargeError);
  // Streamed without a length, endlessly: stops at the limit.
  let sent = 0;
  const endless = new ReadableStream({ pull(controller) { sent += 4096; controller.enqueue(new Uint8Array(4096).fill(32)); } });
  await expect(readJsonLimited(new Response(endless), 64 * 1024, "Gateway")).rejects.toThrow("Gateway sent a response larger than");
  expect(sent).toBeLessThan(200 * 1024);
});
