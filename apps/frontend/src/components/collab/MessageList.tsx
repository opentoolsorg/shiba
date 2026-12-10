import type { JSX, ReactNode, Ref, UIEventHandler, WheelEventHandler } from "react";

export function MessageList({ children, ref, busy, onScroll, onWheel }: {
  children: ReactNode;
  ref?: Ref<HTMLDivElement>;
  busy?: boolean;
  onScroll?: UIEventHandler<HTMLDivElement>;
  onWheel?: WheelEventHandler<HTMLDivElement>;
}): JSX.Element {
  return (
    <div
      ref={ref}
      role="log"
      aria-label="Conversation messages"
      aria-busy={busy || undefined}
      className="flex min-h-64 flex-1 flex-col gap-4 overflow-y-auto p-4 xl:max-h-[60dvh]"
      onScroll={onScroll}
      onWheel={onWheel}
    >
      {children}
    </div>
  );
}
