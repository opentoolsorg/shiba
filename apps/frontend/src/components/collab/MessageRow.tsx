import type { JSX, ReactNode } from "react";
import { useLongPress } from "./MessageActions";

/**
 * One message. The first row of a group carries the avatar; the rest keep its width empty.
 * The reader's own messages sit on the right, like in the employee chat.
 */
export function MessageRow({ id, label, agent, own = false, grouped = false, avatar, actions, onLongPress, children }: {
  id?: string;
  label?: string;
  agent: boolean;
  own?: boolean;
  grouped?: boolean;
  avatar?: ReactNode;
  actions?: ReactNode;
  onLongPress?: () => void;
  children: ReactNode;
}): JSX.Element {
  const longPress = useLongPress(onLongPress ?? (() => {}), Boolean(onLongPress));
  return (
    <article
      id={id}
      aria-label={label}
      tabIndex={id ? -1 : undefined}
      data-sender-kind={agent ? "agent" : "human"}
      data-grouped={grouped || undefined}
      className={`group/message relative min-w-0 rounded-lg px-2 py-0.5 hover:bg-(--surface-subtle) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring) touch:min-h-11 ${grouped ? "" : "mt-4"}`}
      {...longPress}
    >
      <div className="flex min-w-0 gap-3">
        {own ? null : <div className={`w-8 shrink-0 ${grouped ? "" : "pt-0.5"}`}>{grouped ? null : avatar}</div>}
        <div className={`flex min-w-0 flex-1 flex-col ${own ? "items-end pl-12" : "items-start touch:pr-10"}`}>{children}</div>
      </div>
      {actions}
    </article>
  );
}
