const preferenceKey = "openhack-source-editor";

export function readSourceEditor(): string | undefined {
  try { return localStorage.getItem(preferenceKey) ?? undefined; }
  catch { return undefined; }
}

export function saveSourceEditor(editor: string) {
  try { localStorage.setItem(preferenceKey, editor); }
  catch {}
}
