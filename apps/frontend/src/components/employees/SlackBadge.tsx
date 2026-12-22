import type { JSX } from "react";
import { type EmployeeSurfacePlace, integrationLogos } from "@shiba/shared";
import { surfacePlacesText } from "../../employee-surfaces";

const LOGO = integrationLogos("slack")[0]?.src;

/** Says where an employee works in Slack. It shows nothing for an employee that is not in Slack. */
export function SlackBadge({ places }: { places: readonly EmployeeSurfacePlace[] | undefined }): JSX.Element | null {
  const text = surfacePlacesText(places ?? []);
  if (!text) return null;
  return <span title={text.full} className="inline-flex w-fit min-w-0 max-w-full items-center gap-1.5 rounded-full border border-(--border-1) px-2 py-0.5 text-[12px] leading-5 text-(--muted-foreground-1)">
    {LOGO ? <img src={LOGO} alt="" width={14} height={14} className="size-3.5 shrink-0" /> : null}
    <span className="min-w-0 truncate" aria-hidden="true">Slack · {text.short}</span>
    <span className="sr-only">{text.full}</span>
  </span>;
}
