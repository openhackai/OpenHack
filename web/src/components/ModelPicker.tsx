import { NoResults } from "./NoResults";
import { Menu } from "@base-ui/react/menu";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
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
  /** The provider whose models are open; its own search has the focus then, and this one otherwise. */
  const [openModels, setOpenModels] = useState<ProviderRef>();
  /** The provider whose models were open last: the search's arrow keys continue from it. */
  const lastProvider = useRef<ProviderRef>(undefined);
  useEffect(() => {
    if (!open || openModels) return;
    const focus = window.setTimeout(() => searchRef.current?.focus({ preventScroll: true }), 0);
    return () => window.clearTimeout(focus);
  }, [open, openModels]);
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
      if (!next) { setQuery(""); setOpenModels(undefined); lastProvider.current = undefined; }
    }}>
      <Menu.Trigger ref={triggerRef} className="control-field select-trigger composer-pill" aria-label={`Model: ${active?.label ?? provider}, ${label}`}>
        <ProviderMark provider={provider} size={14} />
        <span className="select-value">{label}</span>
        <span className="select-icon"><ChevronDown size={12} /></span>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="select-positioner" side={popupSide} align="end" sideOffset={6} collisionPadding={8}
          collisionAvoidance={{side: "none", align: "shift", fallbackAxisSide: "none"}}>
          <Menu.Popup className="select-popup model-picker" onKeyDownCapture={(event) => typeInto(searchRef.current, event)}>
            <label className="select-search">
              <Search size={14} aria-hidden="true" />
              <input ref={searchRef} className="select-search-input" type="search" aria-label="Search providers and models" placeholder="Search models..." value={query}
                onChange={(event) => { setQuery(event.target.value); lastProvider.current = undefined; }}
                onKeyDown={(event) => {
                  if (event.key === "Escape") return;
                  event.stopPropagation();
                  if (!["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) return;
                  // From the search into the providers, where the menu's own keys take over; Enter also opens the first one.
                  event.preventDefault();
                  const providers = event.currentTarget.closest(".model-picker")!.querySelectorAll<HTMLElement>(".model-picker-provider");
                  const last = visibleGroups.findIndex((group) => group.ref === lastProvider.current);
                  const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
                  const index = last >= 0 ? last + step : event.key === "ArrowUp" ? -1 : 0;
                  const provider = providers[(index + providers.length) % providers.length];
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
                <ProviderModels key={group.ref} group={group} items={visibleItems} active={group.ref === provider} model={model} onChange={onChange}
                  onOpenChange={(next) => {
                    if (next) lastProvider.current = group.ref;
                    setOpenModels((current) => next ? group.ref : current === group.ref ? undefined : current);
                  }} />
              );
            })}
            {!visibleGroups.length && <div className="select-search-empty"><NoResults>No matching providers or models</NoResults></div>}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

/** Typing on a menu's rows goes to that menu's search. */
function typeInto(search: HTMLInputElement | null, event: KeyboardEvent<HTMLElement>) {
  // A provider's models open in a menu of their own, whose keys also pass through the first one.
  if (!search || event.target === search || !event.currentTarget.contains(event.target as Node)) return;
  if (event.key.length !== 1 || event.key === " " || event.metaKey || event.ctrlKey || event.altKey) return;
  event.stopPropagation();
  search.focus();
}

/** One provider's row and the searchable list of its models beside it. */
function ProviderModels({ group, items, active, model, onChange, onOpenChange }: {
  group: ModelGroup;
  items: ProviderModel[];
  active: boolean;
  model?: string;
  onChange: (provider: ProviderRef, model: string) => void;
  onOpenChange: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  /** The menu's size before searching, kept so the list does not jump around as it is filtered. */
  const [size, setSize] = useState<{ width: number; height: number }>();
  const popup = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const listed = items.length > 0;
  useEffect(() => {
    if (!open || !listed) return;
    const focus = window.setTimeout(() => search.current?.focus({ preventScroll: true }), 0);
    return () => window.clearTimeout(focus);
  }, [open, listed]);
  const needle = query.trim().toLowerCase();
  const matches = needle ? items.filter((item) => `${item.label} ${item.id}`.toLowerCase().includes(needle)) : items;
  const rows = () => [...(popup.current?.querySelectorAll<HTMLElement>("[role=menuitemradio]") ?? [])];
  return (
    <Menu.SubmenuRoot onOpenChange={(next) => {
      setOpen(next);
      onOpenChange(next);
      if (next) return;
      setQuery("");
      setSize(undefined);
    }}>
      <Menu.SubmenuTrigger className="select-item model-picker-provider" data-active={active ? "true" : undefined}>
        <ProviderMark provider={group.ref} size={14} />
        <span className="model-picker-name">{group.label}</span>
        {group.current && <span className="model-picker-current">{modelLabel(group, group.current)}</span>}
        <ChevronRight size={12} className="model-picker-chevron" />
      </Menu.SubmenuTrigger>
      <Menu.Portal>
        <Menu.Positioner className="select-positioner" sideOffset={6} collisionPadding={8}>
          <Menu.Popup ref={popup} className="select-popup model-picker-models" style={size}
            onKeyDownCapture={(event) => typeInto(search.current, event)}>
            {items.length > 0 && (
              <label className="select-search">
                <Search size={14} aria-hidden="true" />
                <input ref={search} className="select-search-input" type="search" aria-label={`Search ${group.label} models`} placeholder="Search models..." value={query}
                  onChange={(event) => {
                    if (!size && popup.current) setSize({ width: popup.current.offsetWidth, height: popup.current.offsetHeight });
                    setQuery(event.target.value);
                  }}
                  onKeyDown={(event) => {
                    // With nothing typed, the left arrow goes back to the providers.
                    if (event.key === "Escape" || (event.key === "ArrowLeft" && !query)) return;
                    event.stopPropagation();
                    if (!["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) return;
                    event.preventDefault();
                    // The arrows step into the list, where the menu's own keys take over; Enter picks the first match.
                    const row = event.key === "ArrowUp" ? rows().at(-1) : rows()[0];
                    if (event.key === "Enter") row?.click();
                    else row?.focus();
                  }} />
              </label>
            )}
            {!group.models && <div className="model-picker-note">Loading models</div>}
            {group.models && !items.length && <div className="model-picker-note">No models listed</div>}
            {items.length > 0 && !matches.length && <div className="select-search-empty"><NoResults>No matching models</NoResults></div>}
            <Menu.RadioGroup className="model-picker-list" value={active ? model ?? "" : ""} onValueChange={(value) => onChange(group.ref, String(value))}>
              {matches.map((item) => (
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
}
