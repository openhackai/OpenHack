import { useRef, useState, type FormEvent } from "react";
import type { SettingsResponse, SettingsView } from "../../../src/shared/contracts";
import { customEndpointSchema, type CustomEndpoint, type ProviderStatus } from "../../../src/shared/providers";
import { errorMessage, request } from "../api";
import { Button, Dialog, DialogDescription, DialogTitle, Input, Select } from "./controls";
import { X } from "./nucleo-icons";
import { ErrorBanner } from "./ui";

const EMPTY: CustomEndpoint = { name: "", baseUrl: "", api: "chat_completions", auth: "bearer", header: "" };

/**
 * Set up, edit or remove the custom endpoint: any OpenAI-compatible API with
 * its address, the API it speaks and how it takes a key. The key is saved like
 * any other provider key and never shown again.
 */
export function CustomEndpointSettings({
  settings,
  status,
  disabled,
  onMetadata,
}: {
  settings: SettingsView;
  status?: ProviderStatus;
  disabled?: boolean;
  onMetadata: (settings: SettingsView) => void;
}) {
  const saved = settings.custom;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<CustomEndpoint>(saved ?? EMPTY);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);
  const hasKey = !!status?.savedKeyConfigured;

  function show() {
    setDraft(saved ?? EMPTY);
    setKey("");
    setError(null);
    setOpen(true);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    const parsed = customEndpointSchema.safeParse({ ...draft, header: draft.auth === "header" ? draft.header : "" });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the endpoint settings.");
      return;
    }
    if (parsed.data.auth !== "none" && !key.trim() && !hasKey) {
      setError("Enter the API key for this endpoint.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      let result = await request<SettingsResponse>("/settings", { method: "PATCH", body: JSON.stringify({ custom: parsed.data }) });
      if (parsed.data.auth !== "none" && key.trim()) {
        result = await request<SettingsResponse>("/providers/custom/credentials", { method: "POST", body: JSON.stringify({ key: key.trim() }) });
      } else if (parsed.data.auth === "none" && hasKey) {
        result = await request<SettingsResponse>("/providers/custom/credentials", { method: "DELETE", body: "{}" });
      }
      onMetadata(result.settings);
      setOpen(false);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    setBusy(true);
    setError(null);
    try {
      let result = await request<SettingsResponse>("/settings", {
        method: "PATCH",
        // A removed endpoint can't stay the default provider.
        body: JSON.stringify({ custom: null, ...(settings.provider === "custom" ? { provider: "openai" } : {}) }),
      });
      if (hasKey) result = await request<SettingsResponse>("/providers/custom/credentials", { method: "DELETE", body: "{}" });
      onMetadata(result.settings);
      setOpen(false);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }
  const set = <K extends keyof CustomEndpoint>(name: K, value: CustomEndpoint[K]) => setDraft((current) => ({ ...current, [name]: value }));

  return (
    <>
      <Button className={saved ? "button" : "button primary"} disabled={disabled || busy} onClick={show}>
        {saved ? "Edit" : "Set up"}
      </Button>
      {open && (
        <Dialog open onOpenChange={(next) => { if (!next && !busy) setOpen(false); }} dismissible={!busy} initialFocus={first}>
          <form noValidate onSubmit={submit}>
            <div className="dialog-header">
              <DialogTitle>{saved ? `Edit ${saved.name}` : "Set up a custom endpoint"}</DialogTitle>
              <Button className="icon-button" aria-label="Close" disabled={busy} onClick={() => setOpen(false)}>
                <X size={17} />
              </Button>
            </div>
            <div className="dialog-body">
              <DialogDescription>
                Any OpenAI-compatible API: a gateway such as OpenRouter or LiteLLM, a cloud deployment, or a model server on this machine (vLLM, Ollama, LM Studio).
              </DialogDescription>
              <label className="field">
                <span>Name</span>
                <Input ref={first} value={draft.name} onChange={(event) => set("name", event.target.value)} placeholder="Company gateway" maxLength={60} disabled={busy} />
              </label>
              <label className="field">
                <span>Base URL</span>
                <Input value={draft.baseUrl} onChange={(event) => set("baseUrl", event.target.value)} placeholder="https://gateway.example.com/v1" spellCheck={false} inputMode="url" disabled={busy} />
                <small>The URL before /chat/completions or /responses, usually ending in /v1.</small>
              </label>
              <div className="field">
                <span className="field-label">API</span>
                <Select
                  aria-label="API"
                  value={draft.api}
                  onValueChange={(value) => set("api", value as CustomEndpoint["api"])}
                  options={[
                    { value: "chat_completions", label: "Chat Completions" },
                    { value: "responses", label: "Responses" },
                  ]}
                  disabled={busy}
                />
                <small>Chat Completions works with almost every endpoint. Use Responses for OpenAI and Azure OpenAI.</small>
              </div>
              <div className="field">
                <span className="field-label">Authentication</span>
                <Select
                  aria-label="Authentication"
                  value={draft.auth}
                  onValueChange={(value) => set("auth", value as CustomEndpoint["auth"])}
                  options={[
                    { value: "bearer", label: "API key (Authorization: Bearer)" },
                    { value: "header", label: "API key in another header" },
                    { value: "none", label: "None" },
                  ]}
                  disabled={busy}
                />
              </div>
              {draft.auth === "header" && (
                <label className="field">
                  <span>Header name</span>
                  <Input value={draft.header} onChange={(event) => set("header", event.target.value)} placeholder="api-key" spellCheck={false} disabled={busy} />
                </label>
              )}
              {draft.auth !== "none" && (
                <label className="field">
                  <span>API key</span>
                  <Input
                    type="password"
                    value={key}
                    onChange={(event) => setKey(event.target.value)}
                    autoComplete="new-password"
                    spellCheck={false}
                    maxLength={8192}
                    placeholder={hasKey ? "Saved. Enter a new key to replace it." : "Enter the API key"}
                    disabled={busy}
                  />
                  <small>Saved on this machine in the workspace's credentials.json file with owner-only permissions.</small>
                </label>
              )}
              <ErrorBanner message={error} />
            </div>
            <div className="dialog-footer">
              {saved && (
                <Button className="button tone-danger-text" disabled={busy} onClick={() => void remove()}>
                  Remove endpoint
                </Button>
              )}
              <span className="dialog-footer-spacer" />
              <Button className="button" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" className="button primary" disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
            </div>
          </form>
        </Dialog>
      )}
    </>
  );
}
