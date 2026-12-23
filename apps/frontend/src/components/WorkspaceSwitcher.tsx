import type { JSX } from "react";
import { ChevronDown } from "lucide-react";
import type { TeamWorkspaceSummary } from "@shiba/shared";
import { useShellWorkspaceMenu } from "../layouts/AppShell";
import { WorkspaceHeaderMenu } from "./rail-parts";

/**
 * The workspace at the top of the menu. Inside the app shell it opens the account menu's workspace list;
 * without a shell workspace menu (isolated renders) it stays a plain label.
 */
export function WorkspaceHeaderSwitcher({
  scope,
  workspaceName,
  className = "",
}: {
  scope: "personal" | "workspace";
  workspaceName?: string;
  className?: string;
}): JSX.Element {
  const menu = useShellWorkspaceMenu();
  const checking = menu?.authorityReady === false;
  const selected = menu?.workspaces.find((item) => item.workspaceId === menu.selectedWorkspaceId);
  const name = checking
    ? "Checking workspace…"
    : scope === "workspace"
      ? workspaceName || selected?.name || "Team workspace"
      : "Personal workspace";
  const label = (
    <>
      <span
        className="grid size-6 shrink-0 place-items-center rounded-md bg-(--secondary) text-[12px] font-semibold text-(--muted-foreground-1)"
        aria-hidden="true"
      >
        {name.slice(0, 1).toUpperCase()}
      </span>
      <span className="min-w-0 flex-1 truncate text-left text-[13px] font-medium">{name}</span>
    </>
  );
  return (
    <div className={`shrink-0 ${className}`.trim()}>
      {menu && !checking ? (
        <WorkspaceHeaderMenu
          trigger={{
            "aria-label": `Switch workspace, current: ${name}`,
            className: "flex min-h-11 w-full min-w-0 items-center gap-2 rounded-md px-1 text-(--fg) hover:bg-(--shiba-hover) focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-(--ring) sm:min-h-9 touch:min-h-11",
            children: <>{label}<ChevronDown className="size-3.5 shrink-0 text-(--muted-foreground-2)" aria-hidden="true" /></>,
          }}
          workspaces={menu.workspaces}
          selectedWorkspaceId={menu.selectedWorkspaceId}
          onSelect={menu.onSelect}
          onCreate={menu.onCreate}
        />
      ) : (
        <div className="flex min-w-0 items-center gap-2 px-1">{label}</div>
      )}
    </div>
  );
}
