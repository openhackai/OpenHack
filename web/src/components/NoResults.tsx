import type { ReactNode } from "react";
import { TriangleWarning } from "./nucleo-icons";

/** One line saying a search or filter found nothing, for menus and lists too small for an EmptyState. */
export function NoResults({ children }: { children: ReactNode }) {
  return (
    <span className="no-results">
      <TriangleWarning size={14} />
      <span>{children}</span>
    </span>
  );
}
