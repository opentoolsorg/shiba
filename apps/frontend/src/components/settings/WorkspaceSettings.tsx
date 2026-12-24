import type { TeamWorkspaceDetail, TeamWorkspaceSummary } from "@shiba/shared";
import { useState, type FormEvent, type JSX } from "react";
import { readAhead } from "../../last-answers";
import { teamWorkspaceRequest } from "../../team-workspaces-client";
import { SettingsCard, SettingsFacts, SettingsPageFrame, ReadBoundary, settingsActionClass } from "./SettingsPageChrome";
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

const memoryKeyOf = (workspaceId: string) => `settings-workspace:${workspaceId}`;

/** The people and facts of a team. General, Members, and AI and spending share one read. */
export function useWorkspaceDetail(workspaceId: string) {
  return useSettingsRead((signal) => readWorkspaceDetail(workspaceId, signal), workspaceId, memoryKeyOf(workspaceId));
}
export const readWorkspaceAhead = (workspaceId: string, signal: AbortSignal) =>
  readAhead(memoryKeyOf(workspaceId), signal, () => readWorkspaceDetail(workspaceId, signal));

async function readWorkspaceList(signal: AbortSignal): Promise<TeamWorkspaceSummary[]> {
  const body = (await readSettingsJson("/api/workspaces", undefined, signal)) as { workspaces?: TeamWorkspaceSummary[] };
  return Array.isArray(body.workspaces) ? body.workspaces : [];
}

function WorkspaceNameForm({ workspace, onSaved }: { workspace: TeamWorkspaceDetail; onSaved: () => void }): JSX.Element {
  // The page can show the last answer first. A newer one changes the field only while the person has not typed.
  const [edit, setEdit] = useState<{ name: string; version: number } | null>(null);
  const name = edit?.name ?? workspace.name;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next = name.trim();
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await teamWorkspaceRequest(`/api/workspaces/${encodeURIComponent(workspace.workspaceId)}`, {
        method: "PATCH",
        body: JSON.stringify({ name: next, expectedVersion: edit?.version ?? workspace.version }),
      });
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The name could not be saved. Try again.");
      // The error said that the name changed meanwhile, so the next press may replace it.
      setEdit({ name, version: workspace.version });
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(event) => void save(event)} className="flex flex-wrap items-end gap-2 border-b border-(--border-1) px-4 py-4">
      <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-[12px] font-medium text-(--fg)">
        Workspace name
        <input value={name} maxLength={120} required disabled={busy} onChange={(event) => setEdit({ name: event.target.value, version: edit?.version ?? workspace.version })}
          className="min-h-11 w-full rounded-md border border-(--border-2) bg-(--input) px-3 text-sm font-normal text-(--fg) disabled:opacity-70" />
      </label>
      <button type="submit" className={`${settingsActionClass} disabled:opacity-50`} disabled={busy || !next || next === workspace.name}>{busy ? "Saving…" : "Save name"}</button>
      {error ? <p role="alert" className="basis-full text-xs text-(--destructive)">{error}</p> : null}
    </form>
  );
}

function TeamWorkspaceFacts({ workspaceId, onOpenTeam, onChanged }: { workspaceId: string; onOpenTeam: () => void; onChanged?: () => void }): JSX.Element {
  const { state, reload } = useWorkspaceDetail(workspaceId);
  const [saved, setSaved] = useState(false);
  return (
    <ReadBoundary state={state} onRetry={reload} what="Workspace" loadingClass="min-h-[31rem] sm:min-h-96">
      {(workspace) => {
        const pending = workspace.invitations?.filter((invitation) => invitation.status === "pending").length;
        return (
          <>
            <SettingsCard title={workspace.name}>
              {workspace.membership.role === "member" ? null : (
                <WorkspaceNameForm workspace={workspace} onSaved={() => { setSaved(true); reload(); onChanged?.(); }} />
              )}
              {saved ? <p role="status" className="px-4 pt-3 text-xs text-(--success-fg)">Name saved.</p> : null}
              <SettingsFacts
                facts={[
                  { label: "Workspace ID", value: <span className="font-mono text-[13px]">{workspace.workspaceId}</span> },
                  { label: "Your role", value: <span className="capitalize">{workspace.membership.role}</span> },
                  { label: "Members", value: workspace.members.length },
                  { label: "Pending invitations", value: pending === undefined ? "Visible to owners and admins" : pending },
                  { label: "Created", value: formatDay(workspace.createdAt) },
                ]}
              />
            </SettingsCard>
            <div>
              <button type="button" className={settingsActionClass} onClick={onOpenTeam}>Open Members<span aria-hidden="true">→</span></button>
            </div>
          </>
        );
      }}
    </ReadBoundary>
  );
}

function PersonalWorkspaceFacts({ onSelectWorkspace }: { onSelectWorkspace?: (workspaceId: string) => void }): JSX.Element {
  const { state, reload } = useSettingsRead(readWorkspaceList, "personal", "settings-workspaces");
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

export function WorkspaceSettings({ workspaceId, onOpenTeam, onSelectWorkspace, onChanged }: { workspaceId?: string; onOpenTeam: () => void; onSelectWorkspace?: (workspaceId: string) => void; onChanged?: () => void }): JSX.Element {
  return (
    <SettingsPageFrame title="General" description="This workspace, how its employees write, and your own memory.">
      {workspaceId ? <TeamWorkspaceFacts workspaceId={workspaceId} onOpenTeam={onOpenTeam} onChanged={onChanged} /> : <PersonalWorkspaceFacts onSelectWorkspace={onSelectWorkspace} />}
      <WorkspaceBehaviourSettings workspaceId={workspaceId} />
      <CompanyBrainSettings workspaceId={workspaceId} />
      <MemoryControls />
    </SettingsPageFrame>
  );
}
