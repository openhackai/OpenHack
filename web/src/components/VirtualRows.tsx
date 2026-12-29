import { useRef, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

/** A bounded, measured list for finding rows whose content may expand. */
export function VirtualRows<T>({ items, itemKey, render, estimateSize, maxHeight = 420, className = "" }: {
  items: T[];
  itemKey: (item: T) => string;
  render: (item: T) => ReactNode;
  estimateSize: number;
  maxHeight?: number;
  className?: string;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => estimateSize,
    getItemKey: (index) => itemKey(items[index]!),
    overscan: 6,
  });
  const total = virtualizer.getTotalSize();
  return (
    <div ref={scrollRef} className={`virtual-rows-scroll ${className}`} style={{height: Math.min(total, maxHeight)}}>
      <div className="virtual-rows-inner" style={{height: total}}>
        {virtualizer.getVirtualItems().map((row) => (
          <div key={row.key} ref={virtualizer.measureElement} data-index={row.index} className="virtual-rows-item" style={{transform: `translateY(${row.start}px)`}}>
            {render(items[row.index]!)}
          </div>
        ))}
      </div>
    </div>
  );
}
