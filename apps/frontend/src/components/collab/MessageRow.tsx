import type { JSX, ReactNode } from "react";
import { useLongPress } from "./OwnMessageActions";

export function MessageRow({ id, agent, onLongPress, children }: { id?: string; agent: boolean; onLongPress?: () => void; children: ReactNode }): JSX.Element {
  const longPress = useLongPress(onLongPress ?? (() => {}), Boolean(onLongPress));
  return (
    <article
      id={id}
      tabIndex={id ? -1 : undefined}
      className={`min-w-0 border-l-2 p-3 ${agent ? "border-[var(--navy)] bg-[var(--panel-2)]" : "border-[var(--line)]"}`}
      {...longPress}
    >
      {children}
    </article>
  );
}
