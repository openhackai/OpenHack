import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";
import "./components/controls/controls.css";
import "./geist-pages.css";
import { TooltipProvider } from "./components/controls";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { markStale } from "./stale-build";
import { UpdateNotice } from "./components/UpdateNotice";
import { getLang, hasExplicitLang, setLang, type Lang } from "./i18n/state";

// Vite reports a code-split file that failed to load; after an update that means this tab is stale.
// The failure still reaches the caller's fallback; the notice offers a reload instead of forcing one.
window.addEventListener("vite:preloadError", () => markStale());

/**
 * The workspace language (CLI or another browser) is authoritative unless this device made an
 * explicit choice in the settings UI. Hydration never persists, so it cannot pin the value.
 */
async function applyServerLang(): Promise<void> {
  let lang: Lang | undefined;
  try {
    const res = await fetch("/api/settings", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      const candidate = data?.settings?.lang;
      if (candidate === "id" || candidate === "en") lang = candidate;
    }
  } catch {
    // offline: fall back to the last stored choice
  }
  if (lang === undefined) {
    try {
      const saved = window.localStorage.getItem("openhack.langChoice");
      lang = saved === "id" || saved === "en" ? saved : undefined;
    } catch {
      lang = undefined;
    }
  }
  if (lang === undefined) return;
  if (hasExplicitLang()) return;
  if (lang !== getLang()) setLang(lang, { reload: false, persist: false });
}

async function boot() {
  await applyServerLang();
  createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <ErrorBoundary where="the dashboard">
        <TooltipProvider delay={400}>
          <App />
          <UpdateNotice />
        </TooltipProvider>
      </ErrorBoundary>
    </React.StrictMode>,
  );
  // The workspace language can change while this tab is idle (CLI, another browser, another window).
  window.addEventListener("focus", () => void applyServerLang());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void applyServerLang();
  });
}

void boot();