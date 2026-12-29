import { useEffect, useState } from "react";
import { Button } from "./controls/Button";
import { Check, Copy } from "./nucleo-icons";
import { GeminiMark, ProviderIcon } from "./provider-icons";

/** The coding agents the copied markdown is meant for. */
function AgentLogos() {
  return (
    <span className="logo-row" aria-hidden="true">
      <span className="logo-item"><ProviderIcon provider="claude-code" size={12} /></span>
      <span className="logo-item"><ProviderIcon provider="codex" size={12} /></span>
      <span className="logo-item"><GeminiMark size={12} /></span>
    </span>
  );
}

/** "Copy for Agent": copies markdown a coding agent can act on. A plain "Copy" (a code block) keeps the copy icon. */
export function CopyForAgent({
  markdown,
  label = "Copy for Agent",
  disabled,
  className = "",
}: {
  markdown: () => string;
  label?: string;
  disabled?: boolean;
  className?: string;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const timer = window.setTimeout(() => setState("idle"), 2000);
    return () => window.clearTimeout(timer);
  }, [state]);
  const plain = label === "Copy";
  const text = state === "copied" ? "Copied" : state === "failed" ? (plain ? "Failed" : "Copy failed") : label;
  return (
    <Button
      className={`button copy-agent ${className}`}
      disabled={disabled}
      onClick={() =>
        void navigator.clipboard
          .writeText(markdown())
          .then(() => setState("copied"))
          .catch(() => setState("failed"))
      }
    >
      {!plain ? <AgentLogos /> : state === "copied" ? <Check size={13} /> : <Copy size={13} />}
      <span className="copy-label">
        <span aria-live="polite">{text}</span>
        {/* Hold the width of the widest text, so the button never changes size. */}
        <span aria-hidden="true">{label}</span>
        <span aria-hidden="true">Copied</span>
      </span>
    </Button>
  );
}
