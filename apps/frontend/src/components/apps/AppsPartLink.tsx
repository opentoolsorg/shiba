import { createContext, useContext, type JSX, type ReactNode } from "react";
import { appsPartPath, type AppsPart } from "./apps-parts";

/** Opens a part of Apps in place. Without it a link is an ordinary page load. */
export const AppsPartContext = createContext<((part: AppsPart | null) => void) | null>(null);

/** A real link, so it can open in a new tab. A plain click stays in the page. */
export function AppsPartLink({ part, className, children }: { part: AppsPart | null; className?: string; children: ReactNode }): JSX.Element {
  const open = useContext(AppsPartContext);
  return (
    <a
      href={appsPartPath(part)}
      className={className}
      onClick={(event) => {
        if (!open || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        open(part);
      }}
    >
      {children}
    </a>
  );
}
