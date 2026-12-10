import type { JSX } from "react";
import { ReadBoundary, SettingsCard, SettingsNote, SettingsPageFrame, UnavailableState, settingsActionClass } from "./SettingsPageChrome";
import { useSettingsRead } from "./settings-read";
import { formatDay, readWorkspaceDetail } from "./WorkspaceSettings";

function TeamMembers({ workspaceId, actorId, onOpenTeam }: { workspaceId: string; actorId?: string | null; onOpenTeam: () => void }): JSX.Element {
  const { state, reload } = useSettingsRead((signal) => readWorkspaceDetail(workspaceId, signal), workspaceId);
  const actor = actorId?.trim().toLowerCase();
  return (
    <ReadBoundary state={state} onRetry={reload} what="Members">
      {(workspace) => {
        const pending = workspace.invitations?.filter((invitation) => invitation.status === "pending");
        return (
          <>
            <SettingsCard title={`Members (${workspace.members.length})`}>
              <ul className="m-0 flex list-none flex-col p-0">
                {workspace.members.map((member) => (
                  <li key={member.userId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-[var(--border-1)] px-4 py-3 last:border-b-0">
                    <div className="min-w-0">
                      <p className="break-words text-sm text-[var(--fg)]">
                        {member.displayName?.trim() || member.userId}
                        {member.userId === actor ? <span className="ml-2 text-[12px] text-[var(--muted-foreground-2)]">You</span> : null}
                      </p>
                      {member.displayName?.trim() ? <p className="break-all text-[12px] text-[var(--muted-foreground-2)]">{member.userId}</p> : null}
                    </div>
                    <p className="text-[12px] text-[var(--muted-foreground-2)]">
                      <span className="font-medium capitalize text-[var(--fg)]">{member.role}</span>
                      <span aria-hidden="true"> · </span>
                      Joined {formatDay(member.joinedAt)}
                    </p>
                  </li>
                ))}
              </ul>
            </SettingsCard>
            {pending === undefined ? (
              <SettingsNote>Pending invitations are visible to workspace owners and admins.</SettingsNote>
            ) : (
              <SettingsCard title={`Pending invitations (${pending.length})`}>
                {pending.length === 0 ? (
                  <p className="px-4 py-4 text-xs text-[var(--muted-foreground-1)]">No invitations are waiting.</p>
                ) : (
                  <ul className="m-0 flex list-none flex-col p-0">
                    {pending.map((invitation) => (
                      <li key={invitation.invitationId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-[var(--border-1)] px-4 py-3 last:border-b-0">
                        <p className="break-all text-sm text-[var(--fg)]">{invitation.email}</p>
                        <p className="text-[12px] text-[var(--muted-foreground-2)]">
                          <span className="capitalize">{invitation.role}</span>
                          <span aria-hidden="true"> · </span>
                          Expires {formatDay(invitation.expiresAt)}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </SettingsCard>
            )}
            <SettingsNote>Membership is a human grant. It does not give any employee, app or machine access. Invitations and role changes are made in Team.</SettingsNote>
            <div>
              <button type="button" className={settingsActionClass} onClick={onOpenTeam}>Manage in Team<span aria-hidden="true">→</span></button>
            </div>
          </>
        );
      }}
    </ReadBoundary>
  );
}

export function MembersSettings({ workspaceId, actorId, onOpenTeam }: { workspaceId?: string; actorId?: string | null; onOpenTeam: () => void }): JSX.Element {
  return (
    <SettingsPageFrame title="Members" description="Everyone with an explicit role in the selected team workspace.">
      {workspaceId ? (
        <TeamMembers workspaceId={workspaceId} actorId={actorId} onOpenTeam={onOpenTeam} />
      ) : (
        <UnavailableState title="No team workspace selected" reason="Members belong to a team workspace. Your personal workspace has no member list. Select a team workspace to see its members." />
      )}
    </SettingsPageFrame>
  );
}
