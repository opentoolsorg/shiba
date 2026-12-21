import type { JSX, ReactNode } from "react";
import { useLongPress } from "./OwnMessageActions";

export function MessageRow({ id, agent, avatar, onLongPress, children }: { id?: string; agent: boolean; avatar?: ReactNode; onLongPress?: () => void; children: ReactNode }): JSX.Element {
  const longPress = useLongPress(onLongPress ?? (() => {}), Boolean(onLongPress));
  return (
    <article
      id={id}
      tabIndex={id ? -1 : undefined}
      data-sender-kind={agent ? "agent" : "human"}
      className="min-w-0 px-2 py-3 sm:px-3"
      {...longPress}
    >
      <div className="flex min-w-0 gap-3">
        {avatar ? <div className="mt-0.5 size-8 shrink-0">{avatar}</div> : null}
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </article>
  );
}
