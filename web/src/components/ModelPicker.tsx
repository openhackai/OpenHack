import { Menu } from "@base-ui/react/menu";
import { useEffect, useRef, useState } from "react";
import type { ProviderModel, ProviderRef } from "../../../src/shared/providers";
import { Check, ChevronDown, ChevronRight, Search } from "./nucleo-icons";
import { ProviderMark } from "./provider-icons";

/** One provider in the picker; `models` is undefined while its list loads. */
export interface ModelGroup { ref: ProviderRef; label: string; models?: ProviderModel[]; current?: string }

const modelLabel = (group: ModelGroup | undefined, id?: string) => (id ? group?.models?.find((item) => item.id === id)?.label ?? id : undefined);

/**
 * Composer model picker (one dropdown): the menu lists the ready providers;
 * opening a provider (hover or click) shows its models in a second menu
 * beside it. Picking a model picks its provider too.
 */
export function ModelPicker({ groups, provider, model, onChange }: {
  groups: ModelGroup[];
  provider: ProviderRef;
  model?: string;
  onChange: (provider: ProviderRef, model: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [popupSide, setPopupSide] = useState<"top" | "bottom">("bottom");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) return;
    const focus = window.setTimeout(() => searchRef.current?.focus(), 0);
    return () => window.clearTimeout(focus);
  }, [open]);
  const active = groups.find((group) => group.ref === provider);
  const label = modelLabel(active, model) ?? active?.label ?? provider;
  const needle = query.trim().toLowerCase();
  const visibleGroups = groups.filter((group) =>
    !needle || group.label.toLowerCase().includes(needle) ||
    (group.models ?? []).some((item) => `${item.label} ${item.id}`.toLowerCase().includes(needle)) ||
    group.current?.toLowerCase().includes(needle));
  return (
    <Menu.Root onOpenChange={(next) => {
      if (next && triggerRef.current) {
        const rect = triggerRef.current.getBoundingClientRect();
        const expectedHeight = Math.min(groups.length * 36, 320) + 64;
        const below = window.innerHeight - rect.bottom - 12;
        const above = rect.top - 12;
        setPopupSide(below < expectedHeight && above > below ? "top" : "bottom");
      }
      setOpen(next);
      if (!next) setQuery("");
    }}>
      <Menu.Trigger ref={triggerRef} className="control-field select-trigger composer-pill" aria-label={`Model: ${active?.label ?? provider}, ${label}`}>
        <ProviderMark provider={provider} size={14} />
        <span className="select-value">{label}</span>
        <span className="select-icon"><ChevronDown size={12} /></span>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="select-positioner" side={popupSide} align="end" sideOffset={6} collisionPadding={8}
          collisionAvoidance={{side: "none", align: "shift", fallbackAxisSide: "none"}}>
          <Menu.Popup className="select-popup model-picker">
            <label className="select-search">
              <Search size={14} aria-hidden="true" />
              <input ref={searchRef} className="select-search-input" type="search" aria-label="Search providers and models" placeholder="Search models..." value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") return;
                  event.stopPropagation();
                  if (!["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) return;
                  // From the search into the providers, where the menu's own keys take over; Enter also opens the first one.
                  event.preventDefault();
                  const providers = event.currentTarget.closest(".model-picker")!.querySelectorAll<HTMLElement>(".model-picker-provider");
                  const provider = providers[event.key === "ArrowUp" ? providers.length - 1 : 0];
                  provider?.focus();
                  if (event.key === "Enter") provider?.click();
                }} />
            </label>
            {visibleGroups.map((group) => {
              // A provider that can't list models still offers its saved model.
              const items = group.models?.length ? group.models : group.current ? [{ id: group.current, label: group.current }] : [];
              const visibleItems = needle && !group.label.toLowerCase().includes(needle)
                ? items.filter((item) => `${item.label} ${item.id}`.toLowerCase().includes(needle)) : items;
              return (
                <Menu.SubmenuRoot key={group.ref}>
                  <Menu.SubmenuTrigger className="select-item model-picker-provider" data-active={group.ref === provider ? "true" : undefined}>
                    <ProviderMark provider={group.ref} size={14} />
                    <span className="model-picker-name">{group.label}</span>
                    {group.current && <span className="model-picker-current">{modelLabel(group, group.current)}</span>}
                    <ChevronRight size={12} className="model-picker-chevron" />
                  </Menu.SubmenuTrigger>
                  <Menu.Portal>
                    <Menu.Positioner className="select-positioner" sideOffset={6} collisionPadding={8}>
                      <Menu.Popup className="select-popup model-picker-models">
                        {!group.models && <div className="model-picker-note">Loading models</div>}
                        {group.models && !items.length && <div className="model-picker-note">No models listed</div>}
                        <Menu.RadioGroup value={group.ref === provider ? model ?? "" : ""} onValueChange={(value) => onChange(group.ref, String(value))}>
                          {visibleItems.map((item) => (
                            <Menu.RadioItem key={item.id} value={item.id} closeOnClick className="select-item">
                              <span>{item.label}</span>
                              <Menu.RadioItemIndicator className="select-indicator"><Check size={14} /></Menu.RadioItemIndicator>
                            </Menu.RadioItem>
                          ))}
                        </Menu.RadioGroup>
                      </Menu.Popup>
                    </Menu.Positioner>
                  </Menu.Portal>
                </Menu.SubmenuRoot>
              );
            })}
            {!visibleGroups.length && <div className="select-search-empty">No matching providers or models</div>}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
