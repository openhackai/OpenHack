import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import type { KeyboardEventHandler, ReactNode, RefObject } from "react";
export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
  dismissible?: boolean;
  initialFocus?: RefObject<HTMLElement | null>;
  className?: string;
  onKeyDownCapture?: KeyboardEventHandler<HTMLDivElement>;
}
export function Dialog({
  open,
  onOpenChange,
  children,
  dismissible = true,
  initialFocus,
  className,
  onKeyDownCapture,
}: DialogProps) {
  return (
    <BaseDialog.Root
      open={open}
      onOpenChange={(next, details) => {
        if (!next && !dismissible) {
          details.cancel();
          return;
        }
        onOpenChange(next);
      }}
    >
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="dialog-backdrop" />
        <BaseDialog.Viewport className="dialog-viewport">
          <BaseDialog.Popup className={className ? `dialog ${className}` : "dialog"} initialFocus={initialFocus} onKeyDownCapture={onKeyDownCapture}>
            {children}
          </BaseDialog.Popup>
        </BaseDialog.Viewport>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}
export const DialogTitle = BaseDialog.Title;
export const DialogDescription = BaseDialog.Description;
