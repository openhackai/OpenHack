import { useState, type FormEvent } from "react";
import type { SettingsResponse, SettingsView } from "../../../src/shared/contracts";
import { customEndpointSchema, customKeyName, MIN_CONTEXT_TOKENS, type CustomEndpoint, type ProviderStatus } from "../../../src/shared/providers";
import { errorMessage, request } from "../api";
import { Button, Dialog, DialogTitle, Input, Select } from "./controls";
import { Monitor, X } from "./nucleo-icons";
import { BrandMark } from "./provider-icons";
import { LOCAL_SERVERS } from "../provider-presets";
import { ErrorBanner } from "./ui";

type Draft = Omit<CustomEndpoint, "id">;
const EMPTY: Draft = { name: "", baseUrl: "", api: "chat_completions", auth: "bearer", header: "" };

/**
 * Add a model server running on this machine. It is saved as a custom endpoint that speaks Chat
 * Completions, with a key only if one is entered.
 */
export function LocalModelForm({ settings, disabled, onMetadata, onCancel }: {
  settings: SettingsView;
  disabled?: boolean;
  onMetadata: (settings: SettingsView) => void;
  onCancel: () => void;
}) {
  const [server, setServer] = useState(LOCAL_SERVERS[0]!.key);
  const [baseUrl, setBaseUrl] = useState(LOCAL_SERVERS[0]!.baseUrl);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const label = LOCAL_SERVERS.find((item) => item.key === server)?.label ?? "Local LLM";
    const parsed = customEndpointSchema.safeParse({
      id: crypto.randomUUID(), name: label, baseUrl, api: "chat_completions", auth: key.trim() ? "bearer" : "none", header: "",
    });
    if (!parsed.success) {
      setError("Enter the server's address, such as http://localhost:8080/v1.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      let result = await saveEndpoints([...(settings.customEndpoints ?? []), parsed.data]);
      if (key.trim()) {
        try {
          result = await saveKey(parsed.data.id, key.trim());
        } catch (failure) {
          // The key was refused: don't leave a server without one behind.
          await saveEndpoints((result.settings.customEndpoints ?? []).filter((item) => item.id !== parsed.data.id)).catch(() => undefined);
          throw failure;
        }
      }
      onMetadata(result.settings);
    } catch (failure) {
      setError(errorMessage(failure));
      setBusy(false);
    }
  }

  return (
    <form noValidate className="custom-endpoint-form custom-endpoint-inline" onSubmit={submit}>
      <div className="field">
        <span className="field-label">Server</span>
        <Select
          aria-label="Server"
          value={server}
          onValueChange={(value) => { setServer(value); setBaseUrl(LOCAL_SERVERS.find((item) => item.key === value)?.baseUrl ?? ""); }}
          options={[
            ...LOCAL_SERVERS.map(({ key, label, brand }) => ({ value: key, label, icon: <BrandMark brand={brand} size={14} aria-hidden="true" /> })),
            { value: "other", label: "Other", icon: <Monitor size={14} aria-hidden="true" /> },
          ]}
          disabled={busy || disabled}
        />
      </div>
      <label className="field">
        <span>Base URL</span>
        <Input value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} placeholder="http://localhost:8080/v1" spellCheck={false} inputMode="url" disabled={busy || disabled} />
      </label>
      <label className="field">
        <span>API key</span>
        <KeyInput value={key} onChange={setKey} placeholder="Optional" disabled={busy || disabled} />
      </label>
      <ErrorBanner message={error} />
      <div className="custom-endpoint-actions">
        <span className="dialog-footer-spacer" />
        <Button className="button" disabled={busy} onClick={onCancel}>Cancel</Button>
        <Button type="submit" className="button primary" disabled={busy || disabled}>{busy ? "Saving…" : "Add local LLM"}</Button>
      </div>
    </form>
  );
}

const saveEndpoints = (customEndpoints: CustomEndpoint[], extra: Record<string, unknown> = {}) =>
  request<SettingsResponse>("/settings", { method: "PATCH", body: JSON.stringify({ customEndpoints, ...extra }) });
const saveKey = (id: string, key: string) =>
  request<SettingsResponse>(`/providers/${customKeyName(id)}/credentials`, { method: "POST", body: JSON.stringify({ key }) });

function KeyInput({ value, onChange, placeholder, disabled }: { value: string; onChange: (value: string) => void; placeholder: string; disabled?: boolean }) {
  return (
    <Input
      type="password"
      // An API key, not a login: keep password managers from offering to fill or save it.
      data-1p-ignore
      data-lpignore="true"
      data-bwignore
      data-form-type="other"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      autoComplete="new-password"
      spellCheck={false}
      maxLength={8192}
      placeholder={placeholder}
      disabled={disabled}
    />
  );
}

/**
 * Add a new custom endpoint, or edit/remove an existing one. An endpoint is
 * part of `settings.customEndpoints`; its API key is saved under `custom:<id>`.
 * `inline` renders the form directly (for the "Add" row); otherwise a dialog.
 */
export function CustomEndpointDialog({
  settings,
  endpointId,
  status,
  disabled,
  onMetadata,
  inline = false,
  onCancel,
}: {
  settings: SettingsView;
  endpointId?: string;
  status?: ProviderStatus;
  disabled?: boolean;
  onMetadata: (settings: SettingsView) => void;
  inline?: boolean;
  /** Closes the inline form without saving. */
  onCancel?: () => void;
}) {
  const existing = endpointId ? settings.customEndpoints?.find((e) => e.id === endpointId) : undefined;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(existing ?? EMPTY);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasKey = !!status?.savedKeyConfigured;

  function show() {
    setDraft(existing ?? EMPTY);
    setKey("");
    setError(null);
    setOpen(true);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    const id = existing?.id ?? crypto.randomUUID();
    const parsed = customEndpointSchema.safeParse({
      ...draft, id, header: draft.auth === "header" ? draft.header : "",
      contextTokens: draft.api === "chat_completions" ? draft.contextTokens : undefined,
    });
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
      const endpoints = settings.customEndpoints ?? [];
      const next = existing ? endpoints.map((e) => (e.id === id ? parsed.data : e)) : [...endpoints, parsed.data];
      let result = await saveEndpoints(next);
      const slot = customKeyName(id);
      if (parsed.data.auth !== "none" && key.trim()) {
        result = await saveKey(id, key.trim());
      } else if (parsed.data.auth === "none" && hasKey) {
        result = await request<SettingsResponse>(`/providers/${slot}/credentials`, { method: "DELETE", body: "{}" });
      }
      onMetadata(result.settings);
      setOpen(false);
      if (inline) { setDraft(EMPTY); setKey(""); }
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!existing) return;
    setBusy(true);
    setError(null);
    try {
      const endpoints = (settings.customEndpoints ?? []).filter((e) => e.id !== existing.id);
      // A removed endpoint cannot stay the default provider.
      const wasDefault = settings.provider === `custom:${existing.id}`;
      let result = await saveEndpoints(endpoints, wasDefault ? { provider: "openai" } : {});
      if (hasKey) result = await request<SettingsResponse>(`/providers/${customKeyName(existing.id)}/credentials`, { method: "DELETE", body: "{}" });
      onMetadata(result.settings);
      setOpen(false);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  const set = <K extends keyof Draft>(name: K, value: Draft[K]) => setDraft((current) => ({ ...current, [name]: value }));

  const form = (
    <form noValidate className={inline ? "custom-endpoint-form custom-endpoint-inline" : "custom-endpoint-form custom-endpoint-edit"} onSubmit={submit}>
      <label className="field">
        <span>Name</span>
        <Input value={draft.name} onChange={(event) => set("name", event.target.value)} placeholder="Company gateway" maxLength={60} disabled={busy} />
      </label>
      <label className="field">
        <span>Base URL</span>
        <Input value={draft.baseUrl} onChange={(event) => set("baseUrl", event.target.value)} placeholder="https://gateway.example.com/v1" spellCheck={false} inputMode="url" disabled={busy} />
      </label>
      <div className="field-grid">
        <div className="field">
          <span className="field-label">API</span>
          <Select
            aria-label="API"
            value={draft.api}
            onValueChange={(value) => set("api", value as Draft["api"])}
            options={[
              { value: "chat_completions", label: "Chat Completions" },
              { value: "responses", label: "Responses" },
            ]}
            disabled={busy}
          />
        </div>
        <div className="field">
          <span className="field-label">Authentication</span>
          <Select
            aria-label="Authentication"
            value={draft.auth}
            onValueChange={(value) => set("auth", value as Draft["auth"])}
            options={[
              { value: "bearer", label: "API key (Bearer)" },
              { value: "header", label: "API key in a header" },
              { value: "none", label: "None" },
            ]}
            disabled={busy}
          />
        </div>
      </div>
      {draft.auth === "header" && (
        <label className="field custom-endpoint-header">
          <span>Header name</span>
          <Input value={draft.header} onChange={(event) => set("header", event.target.value)} placeholder="api-key" spellCheck={false} disabled={busy} />
        </label>
      )}
      {draft.auth !== "none" && (
        <label className="field custom-endpoint-key">
          <span>API key</span>
          <KeyInput value={key} onChange={setKey} placeholder={hasKey ? "Saved. Enter a new key to replace it." : "Enter the API key"} disabled={busy} />
        </label>
      )}
      {draft.api === "chat_completions" && (
        <label className="field">
          <span>Context limit for pentests (optional)</span>
          <Input
            type="number"
            value={draft.contextTokens ?? ""}
            onChange={(event) => set("contextTokens", event.target.value === "" ? undefined : Number(event.target.value))}
            min={MIN_CONTEXT_TOKENS}
            step={1000}
            placeholder="No limit"
            disabled={busy}
          />
          <small>
            Tokens each tester may use, reply included. Older command output is shortened to stay within it. Set it for a model server with a small
            context window; testers run at the same time, so divide a window they share.
          </small>
        </label>
      )}
      <ErrorBanner message={error} />
      <div className="custom-endpoint-actions">
        {existing && (
          <Button className="button danger" disabled={busy} onClick={() => void remove()}>
            Remove
          </Button>
        )}
        <span className="dialog-footer-spacer" />
        {(!inline || onCancel) && (
          <Button className="button" disabled={busy} onClick={() => (inline ? onCancel?.() : setOpen(false))}>
            Cancel
          </Button>
        )}
        <Button type="submit" className="button primary" disabled={busy}>
          {busy ? "Saving…" : existing ? "Save changes" : "Add endpoint"}
        </Button>
      </div>
    </form>
  );

  if (inline) {
    return form;
  }

  return (
    <>
      <Button className="button" disabled={disabled || busy} onClick={show}>
        Edit
      </Button>
      {open && (
        <Dialog open className="custom-endpoint-dialog" onOpenChange={(next) => { if (!next && !busy) setOpen(false); }} dismissible={!busy}>
          <div className="dialog-header">
            <DialogTitle>{existing ? `Edit ${existing.name}` : "Custom endpoint"}</DialogTitle>
            <Button className="icon-button" aria-label="Close" disabled={busy} onClick={() => setOpen(false)}>
              <X size={17} />
            </Button>
          </div>
          <div className="dialog-body">{form}</div>
        </Dialog>
      )}
    </>
  );
}
