import { useEffect, useRef } from "react";
import { Textarea } from "./controls/Textarea";

/** Instructions for scans, for the workspace or one project: one textarea, saved shortly after typing stops. */
export function InstructionsCard({ title, description, placeholder, value, onChange, onSave }: {
  title: string;
  description: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  onSave: (value: string) => void;
}) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pending = useRef<string | undefined>(undefined);
  const save = useRef(onSave);
  save.current = onSave;
  // Leaving the tab with a save still waiting sends it now instead of dropping it.
  useEffect(() => () => {
    clearTimeout(timer.current);
    if (pending.current !== undefined) save.current(pending.current);
  }, []);
  return (
    <section className="settings-card">
      <div className="settings-card-header">
        <div>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
      </div>
      <div className="settings-block">
        <Textarea
          rows={8}
          aria-label={title}
          value={value}
          onChange={(event) => {
            const next = event.target.value;
            onChange(next);
            clearTimeout(timer.current);
            pending.current = next;
            timer.current = setTimeout(() => {
              pending.current = undefined;
              onSave(next);
            }, 700);
          }}
          maxLength={12000}
          placeholder={placeholder}
        />
        <div className="settings-block-foot">
          <span>Saves as you type.</span>
          <span className="settings-counter">{value.length.toLocaleString()} / 12,000</span>
        </div>
      </div>
    </section>
  );
}
