import { Menu } from "@base-ui/react/menu";
import type { ProviderModel, ProviderRef } from "../../../src/shared/providers";
import { Check, ChevronDown, ChevronRight } from "./nucleo-icons";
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
  const active = groups.find((group) => group.ref === provider);
  const label = modelLabel(active, model) ?? active?.label ?? provider;
  return (
    <Menu.Root>
      <Menu.Trigger className="control-field select-trigger composer-pill" aria-label={`Model: ${active?.label ?? provider}, ${label}`}>
        <ProviderMark provider={provider} size={14} />
        <span className="select-value">{label}</span>
        <span className="select-icon"><ChevronDown size={12} /></span>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="select-positioner" side="bottom" align="end" sideOffset={6} collisionPadding={8}>
          <Menu.Popup className="select-popup model-picker">
            {groups.map((group) => {
              // A provider that can't list models still offers its saved model.
              const items = group.models?.length ? group.models : group.current ? [{ id: group.current, label: group.current }] : [];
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
                          {items.map((item) => (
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
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
