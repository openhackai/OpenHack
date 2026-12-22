/** A non-2xx dashboard API response; `status` is the HTTP status. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function sessionToken(): string {
  if (typeof document === "undefined") return "";
  return document.querySelector('meta[name="openhack-token"]')?.getAttribute("content") ?? "";
}

export async function request<T>(
  path: string,
  { timeoutMs = 30_000, ...options }: RequestInit & { timeoutMs?: number } = {},
): Promise<T> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const token = sessionToken();
  const response = await fetch(`/api${path}`, {
    ...options,
    signal: options.signal
      ? AbortSignal.any([options.signal, timeout])
      : timeout,
    headers: {
      "Content-Type": "application/json",
      "X-OpenHack-Client": "dashboard",
      ...(token ? { "X-OpenHack-Token": token } : {}),
      ...options.headers,
    },
    cache: "no-store",
  });
  const payload: unknown = await response.json().catch((error: unknown) => {
    if (error instanceof SyntaxError) return null;
    throw error;
  });
  if (!response.ok) {
    const message =
      payload &&
      typeof payload === "object" &&
      "error" in payload &&
      typeof payload.error === "string"
        ? payload.error
        : `Request failed (${response.status}).`;
    throw new ApiError(message, response.status);
  }
  if (payload === null || typeof payload !== "object") {
    throw new Error(
      "The local dashboard returned an invalid response. Please refresh and try again.",
    );
  }
  return payload as T;
}

/** Downloads an API file with the same session header a JSON request uses. */
export async function downloadFile(path: string): Promise<void> {
  const token = sessionToken();
  const response = await fetch(`/api${path}`, {
    headers: {
      "X-OpenHack-Client": "dashboard",
      ...(token ? { "X-OpenHack-Token": token } : {}),
    },
    cache: "no-store",
  });
  if (!response.ok) {
    const message = await response.text().catch(() => "");
    throw new ApiError(message || `Request failed (${response.status}).`, response.status);
  }
  const blob = await response.blob();
  const filename = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? "download";
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const errorMessage = (error: unknown): string =>
  error instanceof Error && error.name === "TimeoutError"
    ? "The local dashboard did not respond in time. Check the current state before retrying."
    : error instanceof Error
      ? error.message
      : "Something went wrong. Please try again.";
