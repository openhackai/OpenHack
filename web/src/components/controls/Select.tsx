import { NoResults } from "../NoResults";
import { Select as BaseSelect } from "@base-ui/react/select";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, Search } from "../nucleo-icons";

export interface SelectOption {
  value: string;
  label: string;
  /** Optional leading mark, shown in the list and on the trigger. */
  icon?: ReactNode;
  /** Muted secondary text after the label (e.g. an exact model ID). */
  detail?: string;
}
export interface SelectProps {
  value: string;
  onValueChange: (value: string) => void;
  options: readonly SelectOption[];
  className?: string;
  /** Muted label shown before the value inside the trigger ("Project  All"). */
  prefix?: string;
  id?: string;
  name?: string;
  disabled?: boolean;
  required?: boolean;
  searchable?: boolean;
  "aria-label"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
}

/** Shared OpenHack select: a keyboard-navigable, portalled Base UI listbox. */
export function Select({
  value,
  onValueChange,
  options,
  className = "",
  prefix,
  id,
  name,
  disabled,
  required,
  searchable = false,
  ...aria
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [popupSide, setPopupSide] = useState<"top" | "bottom">("bottom");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  /** The list's width before searching, kept so it does not resize as it is filtered. */
  const [width, setWidth] = useState<number>();
  const searchNoun = /provider/i.test(aria["aria-label"] ?? "") ? "providers" : /project/i.test(aria["aria-label"] ?? "") ? "projects" : /status/i.test(aria["aria-label"] ?? "") ? "statuses" : "models";
  useEffect(() => {
    if (!open) return;
    const focus = window.setTimeout(() => searchRef.current?.focus(), 0);
    return () => window.clearTimeout(focus);
  }, [open]);
  const needle = query.trim().toLowerCase();
  const visibleOptions = searchable && needle
    ? options.filter((option) => `${option.label} ${option.detail ?? ""} ${option.value}`.toLowerCase().includes(needle))
    : options;
  // The search keeps the focus; the arrow keys move this marker through the results and Enter picks it.
  const listId = useId();
  const [marked, setMarked] = useState(0);
  const markedIndex = Math.min(marked, visibleOptions.length - 1);
  const mark = (index: number) => {
    setMarked(index);
    document.getElementById(`${listId}-${index}`)?.scrollIntoView({ block: "nearest" });
  };
  return (
    <BaseSelect.Root
      value={value}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next);
      }}
      items={options}
      id={id}
      name={name}
      disabled={disabled}
      required={required}
      open={searchable ? open : undefined}
      onOpenChange={searchable ? (next) => {
        if (next && triggerRef.current) {
          const rect = triggerRef.current.getBoundingClientRect();
          const expectedHeight = Math.min(options.length * 36, 320) + 64;
          const below = window.innerHeight - rect.bottom - 12;
          const above = rect.top - 12;
          setPopupSide(below < expectedHeight && above > below ? "top" : "bottom");
        }
        setOpen(next);
        if (next) setMarked(Math.max(0, options.findIndex((option) => option.value === value)));
        else { setQuery(""); setWidth(undefined); }
      } : undefined}
    >
      <BaseSelect.Trigger
        ref={triggerRef}
        className={`control-field select-trigger ${className}`}
        {...aria}
      >
        {prefix && <span className="select-prefix">{prefix}</span>}
        {options.find((option) => option.value === value)?.icon}
        <BaseSelect.Value className="select-value" />
        {options.find((option) => option.value === value)?.detail && (
          <span className="select-detail">{options.find((option) => option.value === value)!.detail}</span>
        )}
        <BaseSelect.Icon className="select-icon">
          <ChevronDown size={12} />
        </BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner
          className="select-positioner"
          side={searchable ? popupSide : undefined}
          collisionAvoidance={searchable ? { side: "none", align: "shift", fallbackAxisSide: "none" } : undefined}
          sideOffset={6}
          alignItemWithTrigger={false}
          align="start"
        >
          <BaseSelect.Popup ref={popupRef} className="select-popup" style={width ? { width } : undefined}>
            {searchable && (
              <label className="select-search">
                <Search size={14} aria-hidden="true" />
                <input
                  ref={searchRef}
                  className="select-search-input"
                  type="search"
                  aria-label={`Search ${searchNoun}`}
                  placeholder={`Search ${searchNoun}...`}
                  value={query}
                  autoFocus
                  role="combobox"
                  aria-expanded="true"
                  aria-autocomplete="list"
                  aria-controls={listId}
                  aria-activedescendant={markedIndex >= 0 ? `${listId}-${markedIndex}` : undefined}
                  onChange={(event) => { setWidth((current) => current ?? popupRef.current?.offsetWidth); setQuery(event.target.value); setMarked(0); }}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") return;
                    event.stopPropagation();
                    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                      event.preventDefault();
                      const count = visibleOptions.length;
                      if (count) mark((markedIndex + (event.key === "ArrowDown" ? 1 : count - 1)) % count);
                    }
                    if (event.key === "Enter") {
                      event.preventDefault();
                      const choice = visibleOptions[markedIndex];
                      if (choice) {
                        onValueChange(choice.value);
                        setOpen(false);
                        setQuery("");
                        setWidth(undefined);
                      }
                    }
                  }}
                />
              </label>
            )}
            <BaseSelect.List className={`select-list${searchable ? " is-searchable" : ""}`} id={searchable ? listId : undefined}
              // Opening or hovering puts the focus on an option; typing should always reach the search.
              onFocus={searchable ? () => searchRef.current?.focus({ preventScroll: true }) : undefined}>
              {visibleOptions.map((option, index) => (
                <BaseSelect.Item
                  key={option.value}
                  value={option.value}
                  render={searchable ? <div id={`${listId}-${index}`} /> : undefined}
                  className={`select-item${searchable && index === markedIndex ? " is-marked" : ""}`}
                  onMouseMove={searchable && index !== markedIndex ? () => setMarked(index) : undefined}
                >
                  {option.icon}
                  <BaseSelect.ItemText className="select-item-text" title={option.label}>{option.label}</BaseSelect.ItemText>
                  {option.detail && <span className="select-detail">{option.detail}</span>}
                  <BaseSelect.ItemIndicator className="select-indicator">
                    <Check size={14} />
                  </BaseSelect.ItemIndicator>
                </BaseSelect.Item>
              ))}
              {searchable && !visibleOptions.length && <div className="select-search-empty"><NoResults>No matching options</NoResults></div>}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}
