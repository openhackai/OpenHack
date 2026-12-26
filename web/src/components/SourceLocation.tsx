import { useRef, useState, type KeyboardEvent } from "react";
import type { EditorInventory } from "../../../src/shared/contracts";
import { request, errorMessage } from "../api";
import { readSourceEditor, saveSourceEditor } from "../source-editor";
import { Dialog, DialogTitle, DialogDescription } from "./controls/Dialog";
import { Button } from "./controls/Button";
import { ArrowUpRight, Check, ChevronDown, CommandKey, ReturnKey, X } from "./nucleo-icons";
import { ErrorBanner } from "./ui";

export function SourceLocation({ findingKey, location }: { findingKey: string; location: string }) {
  const [open, setOpen] = useState(false);
  const [inventory, setInventory] = useState<EditorInventory>();
  const [selected, setSelected] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const selectedOption = useRef<HTMLInputElement>(null);

  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  async function launch(editor: string) {
    await request(`/findings/${encodeURIComponent(findingKey)}/open-source`, {
      method: "POST", body: JSON.stringify(editor === "automatic" ? {} : { editor }),
    });
  }

  async function activate() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      const detected = await request<EditorInventory>("/editors");
      setInventory(detected);
      const saved = readSourceEditor();
      const available = detected.editors.some(editor => editor.id === saved);
      setSelected((available ? saved : detected.automatic) ?? "");
      if ((saved === "automatic" && detected.automatic) || available) await launch(saved!);
      else setOpen(true);
    } catch (failure) {
      setError(errorMessage(failure));
      setOpen(true);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function confirm(setDefault: boolean) {
    if (pending.current || !selected) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      await launch(selected);
      if (setDefault) saveSourceEditor(selected);
      close();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function navigatePicker(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.shiftKey || busy) return;
    if (event.key === "Enter") {
      const setDefault = event.metaKey || event.ctrlKey;
      if (!setDefault && event.target instanceof Element && event.target.closest("button")) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) void confirm(setDefault);
      return;
    }
    if (event.metaKey || event.ctrlKey) return;
    const forward = event.key === "ArrowDown" || event.key === "ArrowRight";
    if (!forward && event.key !== "ArrowUp" && event.key !== "ArrowLeft") return;
    const options = Array.from(event.currentTarget.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
    if (!options.length) return;
    event.preventDefault();
    event.stopPropagation();
    const index = options.findIndex(option => option.checked);
    const next = options[(index + (forward ? 1 : -1) + options.length) % options.length]!;
    setSelected(next.value);
    next.focus();
  }

  return <>
    <button ref={trigger} type="button" className="fd-chip fd-mono source-location" title={`Open ${location} in editor`}
      aria-label={`Open ${location} in editor`} aria-busy={busy} onClick={() => void activate()}>
      <span>{location}</span><ArrowUpRight size={11} aria-hidden="true" />
    </button>
    <Dialog open={open} onOpenChange={next => { if (!next) close(); }} className="source-editor-dialog" initialFocus={selectedOption} onKeyDownCapture={navigatePicker}>
      <div className="dialog-header">
        <DialogTitle>Open in editor</DialogTitle>
        <Button className="icon-button editor-close" aria-label="Close editor picker" onClick={close}><X size={15} /></Button>
      </div>
      <DialogDescription className="editor-file">{location}</DialogDescription>
      <div className="editor-options" role="radiogroup" aria-label="Installed editors">
        {inventory?.editors.map(editor =>
          <label className="editor-option" key={editor.id}>
            <input ref={selected === editor.id ? selectedOption : undefined} type="radio" name="source-editor" value={editor.id} checked={selected === editor.id}
              onChange={() => setSelected(editor.id)} />
            {editor.icon ? <img src={editor.icon} alt="" width="32" height="32" /> : <span className="editor-initial" aria-hidden="true">{editor.name[0]}</span>}
            <span>{editor.name}</span>
            {editor.id === inventory.automatic && <small>Default</small>}
            {selected === editor.id && <Check size={14} />}
          </label>)}
      </div>
      {!error && inventory && !inventory.editors.length && <p className="editor-empty">No supported editor detected. The cited code is available under Evidence.</p>}
      <ErrorBanner message={error} />
      {!!inventory?.editors.length && <div className="dialog-footer">
          <Button className="button primary editor-action" disabled={busy || !selected} aria-keyshortcuts="Enter" onClick={() => void confirm(false)}>
            <span>Open</span><span className="editor-shortcut" aria-hidden="true"><kbd><ReturnKey size={14} /></kbd></span>
          </Button>
          <Button className="button editor-action editor-default" disabled={busy || !selected} aria-keyshortcuts="Meta+Enter Control+Enter"
            title="Open and set as default" onClick={() => void confirm(true)}>
            <span>Set as default</span>
            <span className="editor-shortcut" aria-hidden="true">
              <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? <CommandKey size={14} /> : <ChevronDown size={14} style={{ transform: "rotate(180deg)" }} />}</kbd>
              <kbd><ReturnKey size={14} /></kbd>
            </span>
          </Button>
      </div>}
    </Dialog>
  </>;
}
