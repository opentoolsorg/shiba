import {
  AlertDialog as SdkAlertDialog,
  AlertDialogBackdrop as SdkAlertDialogBackdrop,
  AlertDialogClose as SdkAlertDialogClose,
  AlertDialogContent as SdkAlertDialogContent,
  AlertDialogDescription as SdkAlertDialogDescription,
  AlertDialogTitle as SdkAlertDialogTitle,
  AlertDialogTrigger as SdkAlertDialogTrigger,
} from "@ui-sdk/react/alert-dialog";
import {
  Dialog as SdkDialog,
  DialogBackdrop as SdkDialogBackdrop,
  DialogClose as SdkDialogClose,
  DialogContent as SdkDialogContent,
  DialogDescription as SdkDialogDescription,
  DialogTitle as SdkDialogTitle,
  DialogTrigger as SdkDialogTrigger,
} from "@ui-sdk/react/dialog";
import { X } from "lucide-react";
import type { ComponentProps, JSX, ReactNode } from "react";

function cx(...values: Array<string | undefined | false>): string {
  return values.filter(Boolean).join(" ");
}

type Styled<T> = Omit<T, "className"> & { className?: string };
type BackdropProps = Styled<ComponentProps<typeof SdkDialogBackdrop>>;
type ContentProps = Styled<ComponentProps<typeof SdkDialogContent>> & { position?: "center" | "none" };
type TitleProps = Styled<ComponentProps<typeof SdkDialogTitle>>;
type DescriptionProps = Styled<ComponentProps<typeof SdkDialogDescription>>;
type CloseProps = Styled<ComponentProps<typeof SdkDialogClose>>;
type TriggerProps = Styled<ComponentProps<typeof SdkDialogTrigger>>;
type AlertBackdropProps = Styled<ComponentProps<typeof SdkAlertDialogBackdrop>>;
type AlertContentProps = Styled<ComponentProps<typeof SdkAlertDialogContent>> & { position?: "center" | "none" };
type AlertTitleProps = Styled<ComponentProps<typeof SdkAlertDialogTitle>>;
type AlertDescriptionProps = Styled<ComponentProps<typeof SdkAlertDialogDescription>>;
type AlertCloseProps = Styled<ComponentProps<typeof SdkAlertDialogClose>>;
type AlertTriggerProps = Styled<ComponentProps<typeof SdkAlertDialogTrigger>>;

export const Dialog = SdkDialog;
export const AlertDialog = SdkAlertDialog;

const backdropClass =
  "fixed inset-0 z-50 bg-[var(--scrim)] transition-opacity duration-150 ease-out data-[ending-style]:opacity-0 data-[starting-style]:opacity-0";

const contentVisualClass =
  "flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-lg flex-col overflow-hidden rounded-[var(--radius-overlay)] border border-[var(--border-1)] bg-[var(--card)] text-[var(--fg)] shadow-[var(--sh-overlay)] outline-none transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0";
const contentCenterClass = "fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2";

export function DialogTrigger({ className, ...props }: TriggerProps): JSX.Element {
  return <SdkDialogTrigger className={cx("focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]", className)} {...props} />;
}

export function DialogBackdrop({ className, ...props }: BackdropProps): JSX.Element | null {
  return <SdkDialogBackdrop className={cx(backdropClass, className)} {...props} />;
}

export function DialogContent({ className, position = "center", ...props }: ContentProps): JSX.Element | null {
  return <SdkDialogContent className={cx(position === "center" && contentCenterClass, contentVisualClass, className)} {...props} />;
}

export function DialogTitle({ className, ...props }: TitleProps): JSX.Element {
  return <SdkDialogTitle className={cx("text-sm font-semibold text-[var(--fg)]", className)} {...props} />;
}

export function DialogDescription({ className, ...props }: DescriptionProps): JSX.Element {
  return <SdkDialogDescription className={cx("text-xs text-[var(--muted-foreground-2)]", className)} {...props} />;
}

export function DialogClose({ className, ...props }: CloseProps): JSX.Element {
  return <SdkDialogClose className={cx("focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]", className)} {...props} />;
}

export function DialogIconClose({ className, "aria-label": ariaLabel = "Close", ...props }: CloseProps): JSX.Element {
  return (
    <DialogClose
      aria-label={ariaLabel}
      className={cx("flex size-11 shrink-0 items-center justify-center rounded-[var(--radius-button)] text-[var(--muted-foreground-2)] transition-colors hover:bg-[var(--secondary-hover)] hover:text-[var(--fg)]", className)}
      {...props}
    >
      <X aria-hidden="true" className="size-4" />
    </DialogClose>
  );
}

export function AlertDialogTrigger({ className, ...props }: AlertTriggerProps): JSX.Element {
  return <SdkAlertDialogTrigger className={cx("focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]", className)} {...props} />;
}

export function AlertDialogBackdrop({ className, ...props }: AlertBackdropProps): JSX.Element | null {
  return <SdkAlertDialogBackdrop className={cx(backdropClass, className)} {...props} />;
}

export function AlertDialogContent({ className, position = "center", ...props }: AlertContentProps): JSX.Element | null {
  return <SdkAlertDialogContent className={cx(position === "center" && contentCenterClass, contentVisualClass, className)} {...props} />;
}

export function AlertDialogTitle({ className, ...props }: AlertTitleProps): JSX.Element {
  return <SdkAlertDialogTitle className={cx("text-sm font-semibold text-[var(--fg)]", className)} {...props} />;
}

export function AlertDialogDescription({ className, ...props }: AlertDescriptionProps): JSX.Element {
  return <SdkAlertDialogDescription className={cx("text-xs text-[var(--muted-foreground-2)]", className)} {...props} />;
}

export function AlertDialogClose({ className, ...props }: AlertCloseProps): JSX.Element {
  return <SdkAlertDialogClose className={cx("focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]", className)} {...props} />;
}

export function DialogHeader({ children, className }: { children: ReactNode; className?: string }): JSX.Element {
  return <div className={cx("flex shrink-0 items-start justify-between gap-3 border-b border-[var(--border-1)] px-5 py-4", className)}>{children}</div>;
}

export function DialogBody({ children, className }: { children: ReactNode; className?: string }): JSX.Element {
  return <div className={cx("min-h-0 flex-1 overflow-y-auto px-5 py-4", className)}>{children}</div>;
}

export function DialogFooter({ children, className }: { children: ReactNode; className?: string }): JSX.Element {
  return <div className={cx("flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[var(--border-1)] px-5 py-4", className)}>{children}</div>;
}
