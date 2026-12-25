import { useLayoutEffect, useRef, type ReactNode } from "react";

/** Keep the visible reply in place as rotation or the keyboard resizes the chat. */
export function ChatContent({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const content = ref.current;
    if (!content) return;
    let width = content.clientWidth;
    let height = content.clientHeight;

    const visibleTop = () => {
      const top = content.getBoundingClientRect().top;
      const header = content.querySelector<HTMLElement>(".home-chat-header");
      return header && getComputedStyle(header).position === "sticky"
        ? Math.max(top, header.getBoundingClientRect().bottom)
        : top;
    };
    const capture = () => {
      const top = visibleTop();
      const anchor = [...content.querySelectorAll<HTMLElement>(".home-user-message, .chat-markdown > *")]
        .find((node) => node.getBoundingClientRect().bottom > top);
      const rect = anchor?.getBoundingClientRect();
      return {
        atEnd: content.scrollHeight - content.clientHeight - content.scrollTop <= 24,
        anchor,
        offset: rect ? rect.top - top : 0,
        height: rect?.height ?? 0,
      };
    };
    let position = capture();
    const onScroll = () => {
      // A resize can dispatch scroll before ResizeObserver restores the old anchor.
      if (width === content.clientWidth && height === content.clientHeight) position = capture();
    };
    const observer = new ResizeObserver(() => {
      if (width === content.clientWidth && height === content.clientHeight) return;
      width = content.clientWidth;
      height = content.clientHeight;
      if (position.atEnd) {
        content.scrollTop = content.scrollHeight;
      } else if (position.anchor && content.contains(position.anchor)) {
        const rect = position.anchor.getBoundingClientRect();
        // Preserve the fraction already read when a long paragraph wraps differently.
        const offset = position.offset < 0 && position.height
          ? position.offset * rect.height / position.height
          : position.offset;
        content.scrollTop += rect.top - visibleTop() - offset;
      }
      position = capture();
    });
    content.addEventListener("scroll", onScroll, { passive: true });
    observer.observe(content);
    return () => {
      content.removeEventListener("scroll", onScroll);
      observer.disconnect();
    };
  }, []);
  return <div className="home-chat-content" ref={ref}>{children}</div>;
}
