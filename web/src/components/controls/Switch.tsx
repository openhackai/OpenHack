import { Switch as BaseSwitch } from "@base-ui/react/switch";
import type { ComponentProps } from "react";

type SwitchProps = Pick<ComponentProps<typeof BaseSwitch.Root>,
  "id" | "checked" | "onCheckedChange" | "disabled" | "aria-label" | "aria-labelledby" | "aria-describedby"
>;

export function Switch(props: SwitchProps) {
  return (
    <BaseSwitch.Root {...props} render={<button type="button" />} nativeButton className="control-switch">
      <BaseSwitch.Thumb className="switch-thumb" />
    </BaseSwitch.Root>
  );
}
