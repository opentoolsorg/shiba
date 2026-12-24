import { useRef, type JSX, type PointerEvent } from "react";
import { ListChecks, MoreHorizontal, Pencil, Reply, ThumbsUp, Trash2 } from "lucide-react";
import { MenuCheckboxItem, MenuContent, MenuItem, MenuSeparator, RowMenu } from "../ui/Menu";
import { ToolbarControlButton, ToolbarRoot } from "../ui/Controls";

const LONG_PRESS_MS = 500;

/** Touch-only long press; mouse and pen keep the inline actions. */
export function useLongPress(onLongPress: () => void, enabled: boolean) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fired = useRef(false);
  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  if (!enabled) return {};
  return {
    onPointerDown: (event: PointerEvent) => {
      if (event.pointerType !== "touch") return;
      fired.current = false;
      clear();
      timer.current = setTimeout(() => {
        fired.current = true;
        timer.current = null;
        onLongPress();
      }, LONG_PRESS_MS);
    },
    onPointerUp: clear,
    onPointerMove: clear,
    onPointerCancel: clear,
    onPointerLeave: clear,
    onContextMenu: (event: { preventDefault: () => void }) => {
      if (fired.current) event.preventDefault();
    },
  };
}

const ICON = "disabled:opacity-50 touch:hidden";

/**
 * The actions of one message. A pointer gets a small bar on hover or keyboard focus.
 * Touch gets one button, because a bar under every message would bury the chat.
 */
export function MessageActions({ own, time, menuOpen, onMenuOpenChange, disabled, body, selected, selectDisabled, onSelectedChange, onReact, onOpenThread, onPin, onSave, onFollow, onEdit, onDelete }: {
  own: boolean;
  /** Shown for a message without its own header line. */
  time?: string;
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
  disabled: boolean;
  body: string;
  selected: boolean;
  selectDisabled: boolean;
  onSelectedChange: (selected: boolean) => void;
  onReact: () => void;
  onOpenThread?: () => void;
  onPin: () => void;
  onSave: () => void;
  onFollow: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
}): JSX.Element {
  const change = onEdit || onDelete;
  return (
    <div
      className={`absolute -top-4 right-2 z-[5] flex items-center gap-0.5 rounded-lg border border-(--border-1) bg-(--popover) p-0.5 shadow-card touch:top-0 touch:border-0 touch:bg-transparent touch:p-0 touch:opacity-100 touch:shadow-none ${own ? "touch:left-0 touch:right-auto" : "touch:right-0"} ${menuOpen ? "" : "pointer-events-none opacity-0 group-hover/message:pointer-events-auto group-hover/message:opacity-100 group-focus-within/message:pointer-events-auto group-focus-within/message:opacity-100 touch:pointer-events-auto"}`}
    >
      {time ? <span aria-hidden="true" className="px-1.5 text-[12px] tabular-nums text-(--muted-foreground-2) touch:hidden">{time}</span> : null}
      <ToolbarRoot aria-label="Message actions">
        <ToolbarControlButton aria-label="React" title="React with 👍" disabled={disabled} onClick={onReact} className={ICON}>
          <ThumbsUp aria-hidden="true" className="size-4" />
        </ToolbarControlButton>
        {onOpenThread ? (
          <ToolbarControlButton aria-label="Open thread" title="Reply in a thread" onClick={onOpenThread} className={ICON}>
            <Reply aria-hidden="true" className="size-4" />
          </ToolbarControlButton>
        ) : null}
        {onEdit ? (
          <ToolbarControlButton aria-label="Edit message" title="Edit message" disabled={disabled} onClick={onEdit} className={ICON}>
            <Pencil aria-hidden="true" className="size-4" />
          </ToolbarControlButton>
        ) : null}
        {onDelete ? (
          <ToolbarControlButton aria-label="Delete message" title="Delete message" disabled={disabled} onClick={onDelete} className={ICON}>
            <Trash2 aria-hidden="true" className="size-4" />
          </ToolbarControlButton>
        ) : null}
      </ToolbarRoot>
      <label
        title="Use in the next task request"
        className="relative inline-flex size-9 cursor-pointer items-center justify-center rounded-md text-(--muted-foreground-1) hover:bg-(--secondary) hover:text-(--fg) has-checked:bg-(--primary-soft) has-checked:text-(--text-link) has-disabled:cursor-not-allowed has-disabled:opacity-50 has-focus-visible:outline-solid has-focus-visible:outline-2 has-focus-visible:outline-(--ring) touch:hidden"
      >
        <input
          type="checkbox"
          className="sr-only"
          aria-label={`Include message in next handoff: ${body.slice(0, 80)}`}
          checked={selected}
          disabled={selectDisabled}
          onChange={(event) => onSelectedChange(event.target.checked)}
        />
        <ListChecks aria-hidden="true" className="size-4" />
      </label>
      <RowMenu
        open={menuOpen}
        onOpenChange={onMenuOpenChange}
        trigger={{
          "aria-label": change ? "More actions for your message" : "More message actions",
          className: "inline-flex size-9 items-center justify-center rounded-md text-(--muted-foreground-1) hover:bg-(--secondary) hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--ring) touch:size-11 touch:text-(--muted-foreground-3)",
          children: <MoreHorizontal aria-hidden="true" className="size-4" />,
        }}
      >
        {() => (
          <MenuContent align="end" aria-label={change ? "Your message actions" : "Message actions menu"} className="w-60">
            <MenuItem value="react" disabled={disabled} onSelect={onReact}>React with 👍</MenuItem>
            {onOpenThread ? <MenuItem value="thread" onSelect={onOpenThread}>Reply in a thread</MenuItem> : null}
            <MenuItem value="pin" disabled={disabled} onSelect={onPin}>Pin</MenuItem>
            <MenuItem value="save" disabled={disabled} onSelect={onSave}>Save</MenuItem>
            <MenuItem value="follow" disabled={disabled} onSelect={onFollow}>Follow thread</MenuItem>
            <MenuCheckboxItem value="include" checked={selected} disabled={selectDisabled} onCheckedChange={onSelectedChange}>Use in the next task request</MenuCheckboxItem>
            {change ? <MenuSeparator /> : null}
            {onEdit ? <MenuItem value="edit" disabled={disabled} onSelect={onEdit}>Edit message</MenuItem> : null}
            {onDelete ? <MenuItem value="delete" destructive disabled={disabled} onSelect={onDelete}>Delete message</MenuItem> : null}
          </MenuContent>
        )}
      </RowMenu>
    </div>
  );
}
