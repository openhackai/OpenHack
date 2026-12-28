/**
 * Hosted OpenAI-compatible providers offered by name. Each one is saved as a
 * custom endpoint (Chat Completions, bearer key) at its base URL; first-run
 * setup and Settings · Provider list the same presets.
 */
export interface ProviderPreset { key: string; brand: string; label: string; baseUrl: string }

export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  { key: "openrouter", brand: "openrouter", label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1" },
  { key: "orcarouter", brand: "orcarouter", label: "OrcaRouter", baseUrl: "https://api.orcarouter.ai/v1" },
  { key: "trustedrouter", brand: "trustedrouter", label: "TrustedRouter", baseUrl: "https://api.trustedrouter.com/v1" },
  { key: "together", brand: "together", label: "Together AI", baseUrl: "https://api.together.xyz/v1" },
  { key: "fireworks", brand: "fireworks", label: "Fireworks AI", baseUrl: "https://api.fireworks.ai/inference/v1" },
  { key: "groq", brand: "groq", label: "Groq", baseUrl: "https://api.groq.com/openai/v1" },
  { key: "deepseek", brand: "deepseek", label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1" },
  { key: "mistral", brand: "mistral", label: "Mistral AI", baseUrl: "https://api.mistral.ai/v1" },
  { key: "xai", brand: "xai", label: "xAI", baseUrl: "https://api.x.ai/v1" },
  { key: "cerebras", brand: "cerebras", label: "Cerebras", baseUrl: "https://api.cerebras.ai/v1" },
  { key: "aimlapi", brand: "aimlapi", label: "AI/ML API", baseUrl: "https://api.aimlapi.com/v1" },
  { key: "perplexity", brand: "perplexity", label: "Perplexity Orchestrator", baseUrl: "https://api.perplexity.ai/orchestrator/v1" },
  { key: "gemini", brand: "gemini", label: "Google Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai" },
  { key: "opencode-go", brand: "opencode", label: "OpenCode", baseUrl: "https://opencode.ai/inference/go/openai/v1" },
];

export const normalizeUrl = (url: string) => url.trim().replace(/\/+$/, "").toLowerCase();

/** The preset a saved endpoint was made from, if its URL is a preset's. */
export function presetForUrl(baseUrl: string): ProviderPreset | undefined {
  const url = normalizeUrl(baseUrl);
  return PROVIDER_PRESETS.find((preset) => normalizeUrl(preset.baseUrl) === url);
}

/** Model servers people run on their own machine, at the address each one uses by default. */
export const LOCAL_SERVERS: readonly ProviderPreset[] = [
  { key: "ollama", brand: "ollama", label: "Ollama", baseUrl: "http://localhost:11434/v1" },
  { key: "lmstudio", brand: "lmstudio", label: "LM Studio", baseUrl: "http://localhost:1234/v1" },
  { key: "localai", brand: "localai", label: "LocalAI", baseUrl: "http://localhost:8080/v1" },
  { key: "docker", brand: "docker", label: "Docker Model Runner", baseUrl: "http://localhost:12434/engines/v1" },
  { key: "vllm", brand: "vllm", label: "vLLM", baseUrl: "http://localhost:8000/v1" },
];
/** Ports many programs use, so the port alone does not say which server it is. */
const COMMON_PORTS = new Set(["8000", "8080"]);

function parseUrl(url: string): URL | undefined {
  try { return new URL(url); } catch { return undefined; }
}

/** Whether an endpoint runs on this machine. */
export function isLocalUrl(baseUrl: string): boolean {
  const host = parseUrl(baseUrl)?.hostname;
  return !!host && (/^(localhost|0\.0\.0\.0|\[::1\]|host\.docker\.internal)$/.test(host) || /^127\.\d+\.\d+\.\d+$/.test(host));
}

/** The brand a saved endpoint belongs to: a hosted preset by its URL, or a local server by its name or its own port. */
export function endpointBrand({ name = "", baseUrl }: { name?: string; baseUrl: string }): string | undefined {
  const preset = presetForUrl(baseUrl);
  if (preset) return preset.brand;
  const named = LOCAL_SERVERS.find((server) => name.toLowerCase().includes(server.label.toLowerCase()));
  if (named) return named.brand;
  const port = parseUrl(baseUrl)?.port;
  if (!port || COMMON_PORTS.has(port) || !isLocalUrl(baseUrl)) return undefined;
  return LOCAL_SERVERS.find((server) => parseUrl(server.baseUrl)?.port === port)?.brand;
}
