import {
  type ReactNode,
  type JSX,
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useId,
  useCallback,
  cloneElement,
  isValidElement,
} from "react";
import { createPortal } from "react-dom";

export interface TooltipProps {
  content: ReactNode;
  children: ReactNode;
  shortcut?: string;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  delayMs?: number;
  disabled?: boolean;
  className?: string;
}

interface Coords {
  top: number;
  left: number;
  transform: string;
}

export function Tooltip({
  content,
  children,
  shortcut,
  side = "top",
  align = "center",
  delayMs = 250,
  disabled = false,
  className = "",
}: TooltipProps): JSX.Element {
  const [isOpen, setIsOpen] = useState(false);
  const [coords, setCoords] = useState<Coords | null>(null);
  const [mounted, setMounted] = useState(false);
  const triggerRef = useRef<HTMLElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const tooltipId = useId();

  useEffect(() => {
    setMounted(true);
    return () => setMounted(false);
  }, []);

  const updatePosition = useCallback(() => {
    if (!triggerRef.current || typeof window === "undefined") return;
    const rect = triggerRef.current.getBoundingClientRect();
    const gap = 6;
    let top = 0;
    let left = 0;
    let transform = "";

    switch (side) {
      case "top":
        top = rect.top - gap;
        if (align === "start") {
          left = rect.left;
          transform = "translate(0, -100%)";
        } else if (align === "end") {
          left = rect.right;
          transform = "translate(-100%, -100%)";
        } else {
          left = rect.left + rect.width / 2;
          transform = "translate(-50%, -100%)";
        }
        break;

      case "bottom":
        top = rect.bottom + gap;
        if (align === "start") {
          left = rect.left;
          transform = "translate(0, 0)";
        } else if (align === "end") {
          left = rect.right;
          transform = "translate(-100%, 0)";
        } else {
          left = rect.left + rect.width / 2;
          transform = "translate(-50%, 0)";
        }
        break;

      case "left":
        left = rect.left - gap;
        if (align === "start") {
          top = rect.top;
          transform = "translate(-100%, 0)";
        } else if (align === "end") {
          top = rect.bottom;
          transform = "translate(-100%, -100%)";
        } else {
          top = rect.top + rect.height / 2;
          transform = "translate(-100%, -50%)";
        }
        break;

      case "right":
        left = rect.right + gap;
        if (align === "start") {
          top = rect.top;
          transform = "translate(0, 0)";
        } else if (align === "end") {
          top = rect.bottom;
          transform = "translate(0, -100%)";
        } else {
          top = rect.top + rect.height / 2;
          transform = "translate(0, -50%)";
        }
        break;
    }

    // Clamp into the viewport: edge-aligned tips can land off-screen on small
    // widths. The tooltip translates by -0/50/100% of its own width, so the
    // anchor `left` alone doesn't say where the box lands — use the measured
    // width when available, else the transform multiplier.
    const margin = 8;
    const vw = window.innerWidth;
    const measured = tooltipRef.current?.offsetWidth ?? 0;
    const xMult = transform.startsWith("translate(-100%")
      ? 1
      : transform.startsWith("translate(-50%")
        ? 0.5
        : 0;
    const width = measured || Math.min(260, vw - margin * 2);
    let boxLeft = left - width * xMult;
    if (boxLeft < margin) boxLeft = margin;
    else if (boxLeft > vw - margin - width) boxLeft = Math.max(margin, vw - margin - width);
    left = boxLeft + width * xMult;

    setCoords({ top, left, transform });
  }, [side, align]);

  const show = useCallback(
    (immediate = false) => {
      if (disabled || !content) return;
      // Touch taps emit mouseenter/focus; a hover hint would then stick over the control.
      if (window.matchMedia?.("(hover: none)").matches) return;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      if (immediate || delayMs <= 0) {
        updatePosition();
        setIsOpen(true);
      } else {
        timerRef.current = window.setTimeout(() => {
          updatePosition();
          setIsOpen(true);
        }, delayMs);
      }
    },
    [disabled, content, delayMs, updatePosition],
  );

  const hide = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setIsOpen(false);
  }, []);

  // Re-measure once the portal has mounted: the first open positions with a
  // fallback width because tooltipRef.current is still null at show time.
  useEffect(() => {
    if (isOpen) updatePosition();
  }, [isOpen, updatePosition]);

  // Dialogs open in the browser top layer, which paints above every z-index in
  // the page. Showing the tooltip as a popover puts it in the top layer too,
  // above the dialog that holds its trigger. Without popover support it stays
  // a plain fixed element.
  useLayoutEffect(() => {
    const el = tooltipRef.current;
    if (!isOpen || !el || typeof el.showPopover !== "function") return;
    if (!el.matches(":popover-open")) el.showPopover();
  }, [isOpen, coords]);

  useEffect(() => {
    if (!isOpen) return;

    const handleKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // An open tooltip is the topmost layer; consume the first Escape before
      // dialog bubble handlers close the surface underneath it. When the
      // trigger already controls an expanded popup, that popup owns Escape.
      if (triggerRef.current?.getAttribute("aria-expanded") !== "true") {
        e.preventDefault();
        e.stopPropagation();
      }
      hide();
    };

    const handleScrollOrResize = () => {
      updatePosition();
    };

    window.addEventListener("keydown", handleKey, true);
    window.addEventListener("scroll", handleScrollOrResize, true);
    window.addEventListener("resize", handleScrollOrResize);

    return () => {
      window.removeEventListener("keydown", handleKey, true);
      window.removeEventListener("scroll", handleScrollOrResize, true);
      window.removeEventListener("resize", handleScrollOrResize);
    };
  }, [isOpen, hide, updatePosition]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  let triggerNode: ReactNode;

  if (isValidElement(children)) {
    const childProps = (children.props ?? {}) as Record<string, unknown>;
    triggerNode = cloneElement(children as React.ReactElement<Record<string, unknown>>, {
      ref: (node: HTMLElement | null) => {
        triggerRef.current = node;
        const childRef = (children as { ref?: unknown }).ref;
        if (typeof childRef === "function") {
          childRef(node);
        } else if (childRef && typeof childRef === "object" && "current" in childRef) {
          (childRef as { current: unknown }).current = node;
        }
      },
      onMouseEnter: (e: React.MouseEvent) => {
        (childProps.onMouseEnter as ((e: React.MouseEvent) => void) | undefined)?.(e);
        show(false);
      },
      onMouseLeave: (e: React.MouseEvent) => {
        (childProps.onMouseLeave as ((e: React.MouseEvent) => void) | undefined)?.(e);
        hide();
      },
      onFocus: (e: React.FocusEvent) => {
        (childProps.onFocus as ((e: React.FocusEvent) => void) | undefined)?.(e);
        show(true);
      },
      onBlur: (e: React.FocusEvent) => {
        (childProps.onBlur as ((e: React.FocusEvent) => void) | undefined)?.(e);
        hide();
      },
      onClick: (e: React.MouseEvent) => {
        (childProps.onClick as ((e: React.MouseEvent) => void) | undefined)?.(e);
        hide();
      },
      "aria-describedby": isOpen ? tooltipId : childProps["aria-describedby"],
    });
  } else {
    triggerNode = (
      <span
        ref={(node) => {
          triggerRef.current = node;
        }}
        onMouseEnter={() => show(false)}
        onMouseLeave={hide}
        onFocus={() => show(true)}
        onBlur={hide}
        className="inline-flex"
        aria-describedby={isOpen ? tooltipId : undefined}
      >
        {children}
      </span>
    );
  }

  const tooltipPortal =
    mounted && isOpen && coords && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={tooltipRef}
            id={tooltipId}
            role="tooltip"
            popover="manual"
            style={{
              position: "fixed",
              // Undo the browser's popover defaults (centred with inset: 0 and
              // margin: auto) so top/left place the tooltip.
              right: "auto",
              bottom: "auto",
              margin: 0,
              top: coords.top + "px",
              left: coords.left + "px",
              transform: coords.transform,
            }}
            className={
              "z-50 pointer-events-none select-none px-2 py-1 text-[12px] font-medium text-[var(--fg)] bg-[var(--popover)] border border-[var(--border-2)] rounded-sm shadow-overlay flex items-center gap-1.5 tracking-normal transition-opacity duration-150 animate-in fade-in zoom-in-95 max-w-[calc(100vw-16px)] " +
              className
            }
          >
            <span className="truncate">{content}</span>
            {shortcut ? (
              <kbd className="font-mono text-[12px] font-medium text-[var(--muted-foreground-2)] bg-[var(--secondary)] border border-[var(--border-1)] px-1.5 py-0.5 rounded-kbd leading-none">
                {shortcut}
              </kbd>
            ) : null}
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      {triggerNode}
      {tooltipPortal}
    </>
  );
}
