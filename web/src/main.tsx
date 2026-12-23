import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";
import "./components/controls/controls.css";
import { TooltipProvider } from "./components/controls";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { markStale } from "./stale-build";
import { UpdateNotice } from "./components/UpdateNotice";
import { getLang, setLang } from "./i18n/state";

// Vite reports a code-split file that failed to load; after an update that means this tab is stale.
// The failure still reaches the caller's fallback; the notice offers a reload instead of forcing one.
window.addEventListener("vite:preloadError", () => markStale());

async function boot() {
  try {
    const saved = window.localStorage.getItem("openhack.lang");
    if (saved !== "id" && saved !== "en") {
      const res = await fetch("/api/settings");
      if (res.ok) {
        const data = await res.json();
        const lang = data?.settings?.lang;
        if ((lang === "id" || lang === "en") && lang !== getLang()) setLang(lang, { reload: false });
      }
    }
  } catch {
    // render with local/default language
  }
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
}

void boot();
