import { useRef, type JSX, type PointerEvent } from "react";
import { MoreHorizontal } from "lucide-react";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../ui/Menu";
import { ToolbarControlButton } from "../ui/Controls";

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

export function OwnMessageActions({
  open,
  onOpenChange,
  disabled,
  onEdit,
  onDelete,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  disabled: boolean;
  onEdit?: () => void;
  onDelete?: () => void;
}): JSX.Element {
  return (
    <>
      {onEdit ? (
        <span className="hidden sm:contents">
          <ToolbarControlButton disabled={disabled} onClick={onEdit} aria-label="Edit message" className="min-h-11 px-2 text-[12px] underline disabled:opacity-50">
            Edit
          </ToolbarControlButton>
        </span>
      ) : null}
      {onDelete ? (
        <span className="hidden sm:contents">
          <ToolbarControlButton disabled={disabled} onClick={onDelete} aria-label="Delete message" className="min-h-11 px-2 text-[12px] underline disabled:opacity-50">
            Delete
          </ToolbarControlButton>
        </span>
      ) : null}
      <span className="contents sm:hidden">
        <Menu open={open} onOpenChange={onOpenChange}>
          <MenuTrigger
            aria-label="More actions for your message"
            disabled={disabled}
            className="inline-flex size-11 items-center justify-center text-[var(--ink-2)] disabled:opacity-50"
          >
            <MoreHorizontal aria-hidden="true" size={16} />
          </MenuTrigger>
          <MenuContent align="end" aria-label="Your message actions" className="w-48 text-sm">
            {onEdit ? <MenuItem value="edit" onSelect={onEdit}>Edit message</MenuItem> : null}
            {onDelete ? <MenuItem value="delete" destructive onSelect={onDelete}>Delete message</MenuItem> : null}
          </MenuContent>
        </Menu>
      </span>
    </>
  );
}
