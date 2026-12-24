import type { FormEvent, JSX, Ref } from "react";
import type { TeamWorkspaceDetail } from "@shiba/shared";
import type { Member } from "../../collaboration-client";
import { memberIdentityLabel } from "../../team-workspaces-client";

/** Adds a person to the room: from the list of a team, or by address without one. */
export function RoomInviteForm({ workspaceId, members, workspaceRoster, workspaceRosterUnavailable, inviteField, inviteUserId, setInviteUserId, inviteMember, busy }: {
  workspaceId?: string;
  members: Member[];
  workspaceRoster: TeamWorkspaceDetail["members"] | null;
  workspaceRosterUnavailable: boolean;
  inviteField: Ref<HTMLSelectElement & HTMLInputElement>;
  inviteUserId: string;
  setInviteUserId: (userId: string) => void;
  inviteMember: (event: FormEvent) => void;
  busy: boolean;
}): JSX.Element {
  return (
    <form onSubmit={inviteMember} className="mt-3 flex gap-2">
      {workspaceId ? (
        <select
          ref={inviteField}
          aria-label="Workspace member"
          value={inviteUserId}
          onChange={(event) => setInviteUserId(event.target.value)}
          disabled={!workspaceRoster || busy}
          className="min-h-11 min-w-0 flex-1 rounded-md border border-(--input-border) bg-(--input) px-2 py-2 text-base sm:text-[13px]"
        >
          <option value="">
            {workspaceRosterUnavailable
              ? "Member list unavailable"
              : !workspaceRoster
                ? "Loading workspace members…"
                : "Choose a workspace member"}
          </option>
          {(workspaceRoster ?? [])
            .filter(
              (candidate) =>
                !members.some(
                  (member) =>
                    member.actorKind === "human" &&
                    member.userId === candidate.userId,
                ),
            )
            .map((candidate) => (
              <option key={candidate.userId} value={candidate.userId}>
                {memberIdentityLabel(candidate.displayName, candidate.userId)} · {candidate.role}
              </option>
            ))}
        </select>
      ) : (
        <input
          ref={inviteField}
          aria-label="Member user ID or email"
          value={inviteUserId}
          onChange={(event) => setInviteUserId(event.target.value)}
          placeholder="User ID or email"
          className="min-h-11 min-w-0 flex-1 rounded-md border border-(--input-border) bg-(--input) px-2 py-2 text-base sm:text-[13px]"
        />
      )}
      <button
        type="submit"
        disabled={
          busy ||
          !inviteUserId.trim() ||
          Boolean(workspaceId && !workspaceRoster)
        }
        className="min-h-11 rounded-full border border-(--border-1) px-2 py-2 text-xs disabled:opacity-50"
      >
        Invite
      </button>
    </form>
  );
}
