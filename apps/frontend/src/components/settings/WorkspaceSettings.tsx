import type { TeamWorkspaceDetail, TeamWorkspaceSummary } from "@shiba/shared";
import type { JSX } from "react";
import { SettingsCard, SettingsFacts, SettingsNote, SettingsPageFrame, ReadBoundary, settingsActionClass } from "./SettingsPageChrome";
import { MemoryControls } from "./MemoryControls";
import { readSettingsJson, SettingsReadError, useSettingsRead } from "./settings-read";
import { WorkspaceBehaviourSettings } from "./WorkspaceBehaviour";
import { CompanyBrainSettings } from "./CompanyBrainSettings";

export const formatDay = (ms: number): string =>
  new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

export async function readWorkspaceDetail(workspaceId: string, signal: AbortSignal): Promise<TeamWorkspaceDetail> {
  const body = (await readSettingsJson(`/api/workspaces/${encodeURIComponent(workspaceId)}`, workspaceId, signal)) as { workspace?: TeamWorkspaceDetail };
  const workspace = body.workspace;
  if (!workspace || workspace.workspaceId !== workspaceId || workspace.membership?.workspaceId !== workspaceId || !Array.isArray(workspace.members))
    throw new SettingsReadError("The response belongs to another workspace.", 404);
  if (workspace.members.some((member) => member.workspaceId !== workspaceId))
    throw new SettingsReadError("The member list belongs to another workspace.", 404);
  return workspace;
}

async function readWorkspaceList(signal: AbortSignal): Promise<TeamWorkspaceSummary[]> {
  const body = (await readSettingsJson("/api/workspaces", undefined, signal)) as { workspaces?: TeamWorkspaceSummary[] };
  return Array.isArray(body.workspaces) ? body.workspaces : [];
}

function TeamWorkspaceFacts({ workspaceId, onOpenTeam }: { workspaceId: string; onOpenTeam: () => void }): JSX.Element {
  const { state, reload } = useSettingsRead((signal) => readWorkspaceDetail(workspaceId, signal), workspaceId);
  return (
    <ReadBoundary state={state} onRetry={reload} what="Workspace">
      {(workspace) => {
        const pending = workspace.invitations?.filter((invitation) => invitation.status === "pending").length;
        return (
          <>
            <SettingsCard title={workspace.name}>
              <SettingsFacts
                facts={[
                  { label: "Workspace ID", value: <span className="font-mono text-[13px]">{workspace.workspaceId}</span> },
                  { label: "Your role", value: <span className="capitalize">{workspace.membership.role}</span> },
                  { label: "Members", value: workspace.members.length },
                  { label: "Pending invitations", value: pending === undefined ? "Visible to owners and admins" : pending },
                  { label: "Created", value: formatDay(workspace.createdAt) },
                  { label: "Settings version", value: workspace.version },
                ]}
              />
            </SettingsCard>
            <SettingsNote>
              A role is a human workspace grant. It does not give any employee, app or machine access. Renaming, invitations and role changes are made in Team.
            </SettingsNote>
            <div>
              <button type="button" className={settingsActionClass} onClick={onOpenTeam}>Open Team settings<span aria-hidden="true">→</span></button>
            </div>
          </>
        );
      }}
    </ReadBoundary>
  );
}

function PersonalWorkspaceFacts({ onSelectWorkspace }: { onSelectWorkspace?: (workspaceId: string) => void }): JSX.Element {
  const { state, reload } = useSettingsRead(readWorkspaceList, "personal");
  return (
    <>
      <SettingsCard title="Personal workspace">
        <SettingsFacts facts={[{ label: "Active scope", value: "Personal, only you" }]} />
      </SettingsCard>
      <ReadBoundary state={state} onRetry={reload} what="Team workspaces">
        {(workspaces) => (
          <SettingsCard title="Team workspaces you belong to">
            {workspaces.length === 0 ? (
              <p className="px-4 py-4 text-xs text-(--muted-foreground-1)">You do not belong to a team workspace yet.</p>
            ) : (
              <ul className="m-0 flex list-none flex-col p-0">
                {workspaces.map((workspace) => (
                  <li key={workspace.workspaceId} className="flex flex-wrap items-center justify-between gap-2 border-b border-(--border-1) px-4 py-3 last:border-b-0">
                    <div className="min-w-0">
                      <p className="truncate text-sm text-(--fg)">{workspace.name}</p>
                      <p className="text-[12px] capitalize text-(--muted-foreground-2)">{workspace.membership.role}</p>
                    </div>
                    {onSelectWorkspace ? (
                      <button type="button" className={settingsActionClass} aria-label={`Open ${workspace.name}`} onClick={() => onSelectWorkspace(workspace.workspaceId)}>Open</button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </SettingsCard>
        )}
      </ReadBoundary>
    </>
  );
}

export function WorkspaceSettings({ workspaceId, onOpenTeam, onSelectWorkspace }: { workspaceId?: string; onOpenTeam: () => void; onSelectWorkspace?: (workspaceId: string) => void }): JSX.Element {
  return (
    <SettingsPageFrame title="Workspace" description="The workspace this session is acting in, how its employees write, and your own memory.">
      {workspaceId ? <TeamWorkspaceFacts workspaceId={workspaceId} onOpenTeam={onOpenTeam} /> : <PersonalWorkspaceFacts onSelectWorkspace={onSelectWorkspace} />}
      <WorkspaceBehaviourSettings workspaceId={workspaceId} />
      <CompanyBrainSettings workspaceId={workspaceId} />
      <MemoryControls />
    </SettingsPageFrame>
  );
}
