/** Largest model response read into memory: generous for any completion, far below a runaway body. */
export const MAX_COMPLETION_BYTES = 32 * 1024 * 1024;
/** Largest model list or catalog read into memory. */
export const MAX_LIST_BYTES = 8 * 1024 * 1024;

export class ResponseTooLargeError extends Error {}

/**
 * Reads a response body as JSON, refusing to buffer more than `limit` bytes. A provider (or a
 * misconfigured custom endpoint) that streams an endless or huge body fails cleanly instead of
 * filling memory before schema validation ever runs.
 */
export async function readJsonLimited(response: Response, limit: number, label = "The provider"): Promise<unknown> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) {
    await response.body?.cancel().catch(() => {});
    throw new ResponseTooLargeError(`${label} sent a response larger than ${Math.round(limit / 1024 / 1024)} MB.`);
  }
  if (!response.body) return JSON.parse(await response.text());
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      throw new ResponseTooLargeError(`${label} sent a response larger than ${Math.round(limit / 1024 / 1024)} MB.`);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder().decode(bytes));
}
