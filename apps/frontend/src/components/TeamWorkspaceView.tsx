import { useEffect, useEffectEvent, useId, useRef, useState, type FormEvent, type JSX } from "react";
import { Building2, Check, Copy, Shield, UserPlus, Users, X } from "lucide-react";
import type {
  SentTeamWorkspaceInvitation,
  TeamWorkspaceDetail,
  TeamWorkspaceMembership,
  TeamWorkspaceRole,
} from "@shiba/shared";
import {
  teamWorkspaceInvitationUrl,
  teamWorkspaceRequest,
  TeamWorkspaceRequestError,
} from "../team-workspaces-client";
import { forgetAnswers, keepAnswer, recallAnswer } from "../last-answers";
import { markChecklistDone } from "../onboarding-checklist";
import { createCompletionDrivenPoll, documentVisibilityPause, POLL_REQUEST_TIMEOUT_MS, readErrorText } from "../polling";
import { WorkspaceAiPanel } from "./WorkspaceAiPanel";
import { WorkspaceBillingCard } from "./WorkspaceBillingCard";
import { confirmAction } from "./ui/ConfirmDialog";

const BUTTON_PRIMARY =
  "h-9 px-3.5 rounded-full bg-(--primary) text-(--primary-text) hover:bg-(--button-primary-hover) text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 inline-flex items-center justify-center gap-1.5";
const BUTTON_SECONDARY =
  "h-9 px-3 rounded-full border border-(--border-1) bg-(--card) text-xs font-medium text-(--fg) hover:bg-(--panel) transition-colors disabled:cursor-not-allowed disabled:opacity-50 inline-flex items-center justify-center gap-1.5";
const BUTTON_DANGER =
  "h-9 px-3 rounded-full border border-red-200 dark:border-red-900/50 bg-red-50/60 dark:bg-red-950/20 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-100/70 dark:hover:bg-red-900/40 transition-colors disabled:cursor-not-allowed disabled:opacity-50 inline-flex items-center justify-center gap-1.5";
const FIELD =
  "h-9 min-w-0 rounded-lg border border-(--border-1) bg-(--card) px-3 text-xs text-(--fg) placeholder-(--muted-foreground-3) focus:outline-hidden focus:ring-1 focus:ring-(--ring) disabled:opacity-50";
const PANEL =
  "min-w-0 rounded-xl border border-(--border-1) bg-(--card) p-5 shadow-card";

export interface TeamWorkspaceViewProps {
  actorId: string | null;
  workspaceId?: string;
  /** Scope keys of onboarding checklists the viewer may be working from; invitation completion credits each. */
  checklistScopes?: readonly string[];
  invitationToken?: string;
  onInvitationAccepted?: (workspaceId: string) => void;
  onSelectWorkspace?: (workspaceId: string) => void;
  onChanged?: () => void;
  onOpenChat?: () => void;
  onOpenWork?: () => void;
  onOpenApps?: () => void;
  onOpenAgents?: () => void;
  onOpenToolPolicy?: () => void;
  /** Opens a private chat with an employee. Absent while the workspace has none. */
  onChatWithEmployee?: () => void;
  /** Settings has its own pages for the name, the AI key and billing, so there this shows only the people. */
  membersOnly?: boolean;
  /** People sign in with a Shiba account, so a new person must create one. */
  nativeSession?: boolean;
}

export type TeamWorkspaceTab = "people" | "invitations" | "roles" | "settings";

/** Where a refused action's error renders: next to the form or row that started it. */
type ActionTarget =
  | "create"
  | "accept"
  | "rename"
  | "invite"
  | "copy"
  | `member:${string}`
  | `invitation:${string}`;

/**
 * Only a failed re-read of the workspace proves access is gone: the routes answer 401 for a
 * lost session and 404 once membership is gone. A mutation's own 4xx usually refuses just that
 * action (409 policy or version conflict, 400 validation, 403 origin check).
 */
function lostWorkspaceAccess(cause: unknown): boolean {
  if (cause instanceof TeamWorkspaceRequestError) return [401, 403, 404].includes(cause.status);
  // readWorkspace's membership mismatch is a plain Error; a network failure is a TypeError.
  return cause instanceof Error && !(cause instanceof TypeError);
}

/**
 * Readable label for a workspace member. Memberships carry only `userId` (the verified email
 * today); anything else gets a short fallback so a raw id never stretches the row.
 */
function memberLabel(userId: string): string {
  if (userId.includes("@")) return userId;
  return `Member · ${userId.length > 10 ? `${userId.slice(0, 8)}…` : userId}`;
}

function ActionError({
  error,
  className = "mt-2",
}: {
  error: { id: string; message: string } | null;
  className?: string;
}): JSX.Element | null {
  if (!error) return null;
  return (
    <p id={error.id} role="alert" className={`${className} text-xs text-red-600 dark:text-red-400`}>
      {error.message}
    </p>
  );
}

/** The keyed surface drops all previous-actor data synchronously, before effects run. */
export function TeamWorkspaceView(props: TeamWorkspaceViewProps): JSX.Element {
  const scope = `${props.actorId ?? ""}\0${props.workspaceId ?? ""}`;
  const current = useRef({ scope, token: props.invitationToken, generation: 0 });
  if (current.current.scope !== scope || current.current.token !== props.invitationToken)
    current.current = {
      scope,
      token: props.invitationToken,
      generation: current.current.generation + 1,
    };
  const generation = current.current.generation;
  return (
    <TeamWorkspaceSurface
      key={generation}
      {...props}
      isCurrent={() => current.current.generation === generation}
    />
  );
}

function TeamWorkspaceSurface({
  actorId,
  workspaceId,
  checklistScopes,
  invitationToken,
  onInvitationAccepted,
  onSelectWorkspace,
  onChanged,
  onOpenChat,
  onOpenWork,
  onOpenApps,
  onOpenAgents,
  onOpenToolPolicy,
  onChatWithEmployee,
  membersOnly = false,
  nativeSession = false,
  isCurrent,
}: TeamWorkspaceViewProps & { isCurrent: () => boolean }): JSX.Element {
  const memoryKey = `members:${actorId ?? ""}:${workspaceId ?? ""}`;
  const [workspace, setWorkspace] = useState<TeamWorkspaceDetail | null>(() => recallAnswer<TeamWorkspaceDetail>(memoryKey) ?? null);
  const [loading, setLoading] = useState(Boolean(workspaceId) && !workspace);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [name, setName] = useState(workspace?.name ?? "");
  const nameDirty = useRef(false);
  const [email, setEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<TeamWorkspaceRole>("member");
  const [activeTab, setActiveTab] = useState<TeamWorkspaceTab>(() => {
    if (typeof window === "undefined") return "people";
    const requested = new URLSearchParams(window.location.search).get("teamTab");
    if (membersOnly && requested === "settings") return "people";
    return requested === "people" || requested === "invitations" || requested === "roles" || requested === "settings" ? requested : "people";
  });
  const [createdLink, setCreatedLink] = useState<{
    url: string;
    email: string;
    invitationId: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // True when the last read failed for a reason other than lost access (a 5xx or a dropped connection).
  const [loadFailed, setLoadFailed] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [acceptedToken, setAcceptedToken] = useState<string | null>(null);
  /** Role picked in a row's select but not yet saved, keyed by member userId. */
  const [draftRoles, setDraftRoles] = useState<Record<string, TeamWorkspaceRole>>({});
  const [actionError, setActionError] = useState<{ target: ActionTarget; message: string } | null>(
    null,
  );
  const errorIdBase = useId();
  /** The refused-action message for this target and the id its control's aria-describedby uses. */
  const errorFor = (target: ActionTarget) =>
    actionError?.target === target
      ? { message: actionError.message, id: `${errorIdBase}-${target}` }
      : null;
  const alive = useRef(true);
  const abort = useRef(new AbortController());
  const readEpoch = useRef(0);
  const active = () => alive.current && isCurrent() && !abort.current.signal.aborted;
  const manager = workspace?.membership.role === "owner" || workspace?.membership.role === "admin";
  const path = `/api/workspaces/${encodeURIComponent(workspaceId ?? "")}`;

  const readWorkspace = async (signal = abort.current.signal): Promise<TeamWorkspaceDetail | null> => {
    if (!workspaceId || !actorId) return null;
    const generation = ++readEpoch.current;
    let body: { workspace: TeamWorkspaceDetail };
    try {
      body = await teamWorkspaceRequest<{ workspace: TeamWorkspaceDetail }>(path, { signal });
    } catch (cause) {
      if (active() && generation === readEpoch.current) throw cause;
      return null;
    }
    if (!active() || generation !== readEpoch.current) return null;
    if (
      body.workspace?.workspaceId !== workspaceId ||
      body.workspace.membership?.userId !== actorId.trim().toLowerCase()
    )
      throw new Error("Workspace membership could not be verified.");
    // Never render manager-only data even if an unexpected cache returns it to a member.
    const next =
      body.workspace.membership.role === "member"
        ? { ...body.workspace, invitations: undefined }
        : body.workspace;
    setWorkspace(keepAnswer(memoryKey, next));
    if (next.membership.role !== "owner") setInviteRole("member");
    if (!nameDirty.current) setName(next.name);
    setCreatedLink((previous) =>
      previous &&
      next.membership.role !== "member" &&
      next.invitations?.some(
        (item) => item.invitationId === previous.invitationId && item.status === "pending",
      )
        ? previous
        : null,
    );
    return next;
  };

  const refreshWorkspace = useEffectEvent(async () => {
    if (busyRef.current || !workspaceId || !actorId) return;
    const timeout = AbortSignal.timeout(POLL_REQUEST_TIMEOUT_MS);
    try {
      const next = await readWorkspace(AbortSignal.any([abort.current.signal, timeout]));
      if (active() && next) {
        setError(null);
        setLoadFailed(false);
      }
    } catch (cause) {
      // No answer is not a refusal: a page that shows stays, with its one-time invitation link.
      if (active() && !(timeout.aborted && workspace)) {
        forgetAnswers(memoryKey);
        setWorkspace(null);
        setCreatedLink(null);
        setLoadFailed(timeout.aborted || !lostWorkspaceAccess(cause));
        setError(readErrorText(cause, "Workspace unavailable."));
        if (cause instanceof TeamWorkspaceRequestError && [401, 403, 404].includes(cause.status))
          onChanged?.();
      }
    } finally {
      if (active()) setLoading(false);
    }
  });

  useEffect(() => {
    alive.current = true;
    const controller = new AbortController();
    abort.current = controller;
    const poll = createCompletionDrivenPoll({ intervalMs: 15_000, load: () => refreshWorkspace(), pause: documentVisibilityPause() });
    poll.refresh();
    window.addEventListener("focus", poll.refresh);
    return () => {
      alive.current = false;
      controller.abort();
      poll.stop();
      window.removeEventListener("focus", poll.refresh);
    };
  }, []);

  useEffect(() => {
    if (retryCount === 0) return;
    void refreshWorkspace();
  }, [retryCount]);

  const [newAccountsOff, setNewAccountsOff] = useState(false);
  useEffect(() => {
    if (!nativeSession || !manager) return;
    const controller = new AbortController();
    void fetch("/api/auth/invitation-policy", { cache: "no-store", signal: controller.signal })
      .then(async (response) => (response.ok ? ((await response.json()) as { enabled?: boolean }) : null))
      .then((policy) => { if (!controller.signal.aborted) setNewAccountsOff(policy?.enabled === false); })
      .catch(() => {});
    return () => controller.abort();
  }, [nativeSession, manager]);

  const mutate = async (target: ActionTarget, operation: () => Promise<void>) => {
    if (!actorId || !active() || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    setActionError(null);
    readEpoch.current++;
    try {
      await operation();
    } catch (cause) {
      if (active()) {
        setCreatedLink(null);
        const message = cause instanceof Error ? cause.message : "Workspace operation failed.";
        // A refused action keeps the page; only a failed re-read means access is really gone.
        let lost: Error | null = null;
        if (workspaceId) {
          try {
            await readWorkspace();
          } catch (recheck) {
            if (lostWorkspaceAccess(recheck)) lost = recheck as Error;
          }
        }
        if (lost) {
          if (active()) {
            forgetAnswers(memoryKey);
            setWorkspace(null);
            setError(lost.message);
            onChanged?.();
          }
        } else if (active()) {
          setActionError({ target, message });
        }
      }
    } finally {
      if (active()) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  };

  const createWorkspace = (event: FormEvent) => {
    event.preventDefault();
    void mutate("create", async () => {
      const body = await teamWorkspaceRequest<{ workspace: TeamWorkspaceDetail }>(
        "/api/workspaces",
        {
          method: "POST",
          body: JSON.stringify({ name: name.trim() }),
          signal: abort.current.signal,
        },
      );
      if (active()) {
        onChanged?.();
        onSelectWorkspace?.(body.workspace.workspaceId);
        setNotice("Workspace created. Invite people when you are ready.");
      }
    });
  };

  const renameWorkspace = (event: FormEvent) => {
    event.preventDefault();
    if (!workspace || !manager) return;
    void mutate("rename", async () => {
      await teamWorkspaceRequest(path, {
        method: "PATCH",
        body: JSON.stringify({ name: name.trim(), expectedVersion: workspace.version }),
        signal: abort.current.signal,
      });
      if (!active()) return;
      nameDirty.current = false;
      await readWorkspace();
      if (active()) {
        onChanged?.();
        setNotice("Workspace name updated.");
      }
    });
  };

  const invite = (event: FormEvent) => {
    event.preventDefault();
    if (!manager) return;
    void mutate("invite", async () => {
      setCreatedLink(null);
      const created = await teamWorkspaceRequest<SentTeamWorkspaceInvitation>(
        `${path}/invitations`,
        {
          method: "POST",
          body: JSON.stringify({ email: email.trim(), role: inviteRole }),
          signal: abort.current.signal,
        },
      );
      if (!active()) return;
      const checked = await readWorkspace();
      if (
        !active() ||
        !checked ||
        checked.membership.role === "member" ||
        !checked.invitations?.some(
          (item) =>
            item.invitationId === created.invitation.invitationId && item.status === "pending",
        )
      )
        return;
      setCreatedLink({
        url: teamWorkspaceInvitationUrl(created.token, window.location.origin),
        email: created.invitation.email,
        invitationId: created.invitation.invitationId,
      });
      // The checklist invite item completes only here: an invitation exists, verified.
      const completionScopes = new Set(
        [...(checklistScopes ?? []), workspaceId ?? "", actorId?.trim() ?? "", actorId?.trim().toLowerCase() ?? ""].filter(Boolean),
      );
      // Credit every checklist the viewer could have followed here: workspace creation re-scopes
      // mid-flow, so the active scope alone no longer names the checklist the invite step came from.
      for (const completionScope of completionScopes) markChecklistDone(completionScope, "invite");
      setEmail("");
      setNotice(
        created.emailed
          ? `Invitation sent to ${created.invitation.email}. You can also copy the link below.`
          : "Invitation created. No email was sent. Copy the link below and share it with that person.",
      );
    });
  };

  /** Remove, leave and promote-to-owner ask first; other role changes save on the explicit click. */
  const confirmMemberChange = (
    member: TeamWorkspaceMembership,
    role?: TeamWorkspaceRole,
  ): Promise<boolean> => {
    if (!workspace) return Promise.resolve(false);
    const label = memberLabel(member.userId);
    if (!role && member.userId === workspace.membership.userId)
      return confirmAction({
        title: `Leave ${workspace.name}?`,
        description: "You lose access until someone invites you again.",
        confirmLabel: "Leave workspace",
        cancelLabel: "Cancel",
      });
    if (!role)
      return confirmAction({
        title: `Remove ${label} from ${workspace.name}?`,
        description: "They lose access to its chats and tasks.",
        confirmLabel: "Remove member",
        cancelLabel: "Cancel",
      });
    if (role === "owner")
      return confirmAction({
        title: `Make ${label} an owner?`,
        description: "Owners can remove anyone, including you.",
        confirmLabel: "Make owner",
        cancelLabel: "Cancel",
      });
    return Promise.resolve(true);
  };

  const requestMemberChange = async (member: TeamWorkspaceMembership, role?: TeamWorkspaceRole) => {
    if (busyRef.current || !(await confirmMemberChange(member, role)) || !active()) return;
    if (role)
      setDraftRoles((previous) =>
        Object.fromEntries(Object.entries(previous).filter(([userId]) => userId !== member.userId)),
      );
    changeMember(member, role);
  };

  const changeMember = (member: TeamWorkspaceMembership, role?: TeamWorkspaceRole) => {
    if (!workspace) return;
    void mutate(`member:${member.userId}`, async () => {
      await teamWorkspaceRequest(`${path}/members/${encodeURIComponent(member.userId)}`, {
        method: role ? "PATCH" : "DELETE",
        body: JSON.stringify({ expectedVersion: member.version, ...(role ? { role } : {}) }),
        signal: abort.current.signal,
      });
      if (!active()) return;
      setCreatedLink(null);
      await readWorkspace();
      if (active()) {
        onChanged?.();
        setNotice(
          role
            ? "Member role updated."
            : "Member access removed. Previous room grants are not restored by rejoining.",
        );
      }
    });
  };

  const revoke = (invitationId: string) => {
    void mutate(`invitation:${invitationId}`, async () => {
      await teamWorkspaceRequest(`${path}/invitations/${encodeURIComponent(invitationId)}`, {
        method: "DELETE",
        signal: abort.current.signal,
      });
      if (!active()) return;
      setCreatedLink(null);
      await readWorkspace();
      if (active()) setNotice("Invitation revoked. Its link can no longer be used.");
    });
  };

  const accept = () => {
    if (!invitationToken || acceptedToken === invitationToken) return;
    void mutate("accept", async () => {
      const body = await teamWorkspaceRequest<{ workspace: TeamWorkspaceDetail }>(
        "/api/workspaces/invitations/accept",
        {
          method: "POST",
          body: JSON.stringify({ token: invitationToken }),
          signal: abort.current.signal,
        },
      );
      if (!active()) return;
      setAcceptedToken(invitationToken);
      setNotice("Invitation accepted. You can now open this workspace.");
      onChanged?.();
      onInvitationAccepted?.(body.workspace.workspaceId);
      onSelectWorkspace?.(body.workspace.workspaceId);
    });
  };

  const copyLink = () => {
    if (!createdLink || !manager) return;
    const url = createdLink.url;
    const invitationId = createdLink.invitationId;
    void mutate("copy", async () => {
      const checked = await readWorkspace();
      if (
        !active() ||
        !checked ||
        checked.membership.role === "member" ||
        !checked.invitations?.some(
          (item) => item.invitationId === invitationId && item.status === "pending",
        )
      )
        return;
      if (!navigator.clipboard?.writeText)
        throw new Error(
          "Clipboard unavailable. Open Shiba in a secure browser and allow clipboard access.",
        );
      await navigator.clipboard.writeText(url);
      if (active())
        setNotice("Invitation link copied. It is valid only for the invited email address.");
    });
  };

  const roles: TeamWorkspaceRole[] =
    workspace?.membership.role === "owner" ? ["member", "admin", "owner"] : ["member"];
  const owners = workspace?.members.filter((item) => item.role === "owner").length ?? 0;
  const pendingInvitations = workspace?.invitations?.filter((item) => item.status === "pending").length ?? 0;
  // A refused row action whose row vanished on re-read still needs somewhere visible to render.
  const orphanError = (prefix: "member:" | "invitation:", keys: string[]) =>
    actionError?.target.startsWith(prefix) && !keys.includes(actionError.target)
      ? errorFor(actionError.target)
      : null;
  const memberOrphanError = orphanError(
    "member:",
    workspace?.members.map((item) => `member:${item.userId}`) ?? [],
  );
  const invitationOrphanError = orphanError(
    "invitation:",
    workspace?.invitations?.map((item) => `invitation:${item.invitationId}`) ?? [],
  );

  return (
    <section
      aria-label="Team workspace settings"
      className="flex h-full min-w-0 flex-col overflow-y-auto bg-(--surface-subtle) text-(--fg)"
    >
      {/* Workspace header */}
      <header className="border-b border-(--border-1) bg-(--card) px-6 py-5 shrink-0">
        <div className="mx-auto flex w-full max-w-4xl flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-(--secondary) border border-(--border-1) text-(--fg) font-semibold text-base shadow-card">
              {workspace?.name ? workspace.name.charAt(0).toUpperCase() : <Building2 className="size-5" aria-hidden="true" />}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-semibold text-(--fg) truncate">
                  {workspace?.name ?? "Your team workspace"}
                </h1>
                {workspace?.membership.role ? (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[12px] font-medium bg-(--panel) text-(--fg) capitalize border border-(--border-1)">
                    {workspace.membership.role}
                  </span>
                ) : null}
              </div>
              <p className="text-xs text-(--muted-foreground-1) mt-0.5">
                Workspace · {workspace?.members ? `${workspace.members.length} member${workspace.members.length === 1 ? "" : "s"}` : "Multiplayer"}
              </p>
            </div>
          </div>

          {workspace ? (
            <div className="flex items-center gap-2">
              {onOpenChat ? (
                <button type="button" className={BUTTON_SECONDARY} onClick={onOpenChat}>
                  Open team chats
                </button>
              ) : null}
              {onOpenWork ? (
                <button type="button" className={BUTTON_SECONDARY} onClick={onOpenWork}>
                  View team work
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* Workspace tabs */}
        {workspace ? (
          <div role="group" aria-label="Workspace sections" className="mx-auto flex w-full max-w-4xl items-center gap-1 overflow-x-auto border-t border-(--border-1) mt-5 pt-3 -mb-2">
            {(
              [
                { id: "people", label: "People", count: workspace.members.length },
                ...(manager ? [{ id: "invitations", label: "Invitations", count: pendingInvitations }] : []),
                { id: "roles", label: "Roles & permissions" },
                ...(membersOnly ? [] : [{ id: "settings", label: "General" }]),
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                aria-pressed={activeTab === tab.id}
                onClick={() => setActiveTab(tab.id as TeamWorkspaceTab)}
                className={`min-h-11 shrink-0 px-3 rounded-full text-xs font-medium transition-colors flex items-center gap-1.5 ${
                  activeTab === tab.id
                    ? "bg-(--border-1) text-(--fg)"
                    : "text-(--muted-foreground-1) hover:bg-(--panel) hover:text-(--fg)"
                }`}
              >
                <span>{tab.label}</span>
                {"count" in tab && tab.count !== undefined ? (
                  <span className="text-[12px] tabular-nums text-(--muted-foreground-1)">{tab.count}</span>
                ) : null}
              </button>
            ))}
          </div>
        ) : null}
      </header>

      <div className="px-6 py-6">
      <div className="mx-auto grid w-full max-w-4xl gap-5">
        {error ? (
          <p
            role="alert"
            className="rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50/70 dark:bg-red-950/20 p-3.5 text-xs text-red-600 dark:text-red-400"
          >
            {error}
          </p>
        ) : null}
        {notice ? (
          <p
            role="status"
            className="rounded-xl border border-(--border-1) bg-(--card) p-3.5 text-xs text-(--fg) shadow-card"
          >
            {notice}
          </p>
        ) : null}

        {invitationToken && acceptedToken !== invitationToken ? (
          <div className={PANEL}>
            <h2 className="text-sm font-semibold text-(--fg)">Join a workspace</h2>
            <p className="mt-1 text-xs text-(--muted-foreground-1)">
              This invitation is bound to one exact email address. Acceptance uses your current
              verified account{actorId ? ` (${actorId})` : ""}. Expired, revoked, mismatched or
              already used links cannot grant access.
            </p>
            <div className="mt-4">
              <button
                type="button"
                className={BUTTON_PRIMARY}
                disabled={!actorId || busy}
                onClick={accept}
                aria-describedby={errorFor("accept")?.id}
              >
                Accept invitation
              </button>
              <ActionError error={errorFor("accept")} />
            </div>
            {!actorId ? (
              <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">Sign in and verify your email before accepting.</p>
            ) : null}
          </div>
        ) : null}

        {!actorId ? (
          <div className={PANEL}>
            <p className="text-xs text-(--muted-foreground-1)">Sign in to manage or join a workspace.</p>
          </div>
        ) : !workspaceId ? (
          <form className={PANEL} onSubmit={createWorkspace}>
            <h2 className="text-sm font-semibold text-(--fg)">Create a team workspace</h2>
            <p className="mt-1 text-xs text-(--muted-foreground-1)">
              Your personal workspace remains separate. A new workspace starts with you as its owner
              and no shared private memory or app credentials.
            </p>
            <div className="mt-4 flex flex-wrap items-end gap-2.5">
              <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-xs font-medium text-(--fg)">
                Workspace name
                <input
                  className={FIELD}
                  maxLength={120}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="e.g. Acme Corp"
                  aria-describedby={errorFor("create")?.id}
                  required
                />
              </label>
              <button type="submit" className={BUTTON_PRIMARY} disabled={busy || !name.trim()}>
                Create workspace
              </button>
            </div>
            <ActionError error={errorFor("create")} />
          </form>
        ) : loading ? (
          <div className={PANEL}>
            <p role="status" className="text-xs text-(--muted-foreground-1)">
              Checking workspace membership…
            </p>
          </div>
        ) : !workspace && loadFailed ? (
          <div className={PANEL}>
            <h2 className="text-sm font-semibold text-(--fg)">Couldn't load this workspace</h2>
            <p className="mt-1 text-xs text-(--muted-foreground-1)">
              The server did not respond. This is usually temporary. Try again, or return to your
              personal workspace.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                className={BUTTON_SECONDARY}
                onClick={() => setRetryCount((count) => count + 1)}
              >
                Try again
              </button>
              <button
                type="button"
                className={BUTTON_SECONDARY}
                onClick={() => onSelectWorkspace?.("")}
              >
                Use personal workspace
              </button>
            </div>
          </div>
        ) : !workspace ? (
          <div className={PANEL}>
            <h2 className="text-sm font-semibold text-(--fg)">Workspace unavailable</h2>
            <p className="mt-1 text-xs text-(--muted-foreground-1)">
              Your access may have changed. Choose another workspace or return to your personal
              workspace.
            </p>
            <div className="mt-4">
              <button
                type="button"
                className={BUTTON_SECONDARY}
                onClick={() => onSelectWorkspace?.("")}
              >
                Use personal workspace
              </button>
            </div>
          </div>
        ) : (
          <>
            {membersOnly ? null : <section aria-label="Team coworker launchpad" className="rounded-xl border border-(--border-1) bg-(--card) p-4 text-(--fg) shadow-plate">
              <h2 className="text-sm font-semibold">Workspace quick actions</h2>
              <p className="mt-1 text-xs text-(--ink-2)">
                Bring people, shared context, and Slack together. Your personal chats and credentials stay separate.
              </p>
              <ol className="mt-3 grid min-w-0 gap-3 md:grid-cols-3">
                <li className="min-w-0">
                  <h3 className="text-sm font-semibold">1. Bring your team</h3>
                  <p className="mt-1 text-xs text-(--ink-2)">Workspace membership does not automatically grant access to every room.</p>
                  {manager ? <button type="button" className="mt-2 min-h-11 rounded-full border border-(--line) px-4 text-xs focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--navy)" onClick={() => setActiveTab("invitations")}>Invite teammates</button>
                    : <p className="mt-2 text-xs text-(--ink-2)">Ask a workspace owner or admin to invite teammates.</p>}
                </li>
                <li className="min-w-0">
                  <h3 className="text-sm font-semibold">2. Collaborate in a room</h3>
                  <p className="mt-1 text-xs text-(--ink-2)">Choose room members, chat live, and select shared notes for employee work. Execution still needs human approval.</p>
                  {onOpenChat && <button type="button" className="mt-2 min-h-11 rounded-full border border-(--line) px-4 text-xs focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--navy)" onClick={onOpenChat}>Open shared rooms</button>}
                </li>
                <li className="min-w-0">
                  <h3 className="text-sm font-semibold">3. Connect Slack deliberately</h3>
                  <p className="mt-1 text-xs text-(--ink-2)">An owner manages the installation in Apps. Each member links their own identity and reviews exact-thread intake. Room sharing and outbound messages require separate review.</p>
                  {onOpenApps && <button type="button" className="mt-2 min-h-11 rounded-full border border-(--line) px-4 text-xs focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--navy)" onClick={onOpenApps}>Open Slack setup</button>}
                </li>
              </ol>
              {onOpenAgents && <button type="button" className="mt-4 min-h-11 rounded-full border border-(--line) px-4 text-xs focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-(--navy)" onClick={onOpenAgents}>Set up the team’s employees</button>}
            </section>}
            {/* General Settings Tab (Workspace name & info) */}
            {membersOnly ? null : <div className={`${PANEL} ${activeTab === "settings" ? "block" : "hidden"}`}>
              <div className="flex flex-wrap justify-between gap-2 border-b border-(--border-1) pb-3">
                <div>
                  <h2 className="text-sm font-semibold text-(--fg)">Workspace details</h2>
                  <p className="text-xs text-(--muted-foreground-1) mt-0.5">
                    Workspace identification and settings
                  </p>
                </div>
                <span className="text-xs font-mono text-(--muted-foreground-1)">
                  Your role: {workspace.membership.role}
                </span>
              </div>
              {manager ? (
                <form onSubmit={renameWorkspace} className="mt-4 flex flex-wrap items-end gap-2.5">
                  <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-xs font-medium text-(--fg)">
                    Workspace name
                    <input
                      className={FIELD}
                      value={name}
                      maxLength={120}
                      onChange={(event) => {
                        nameDirty.current = true;
                        setName(event.target.value);
                      }}
                      aria-describedby={errorFor("rename")?.id}
                      required
                    />
                  </label>
                  <button
                    type="submit"
                    className={BUTTON_PRIMARY}
                    disabled={busy || !name.trim() || name.trim() === workspace.name}
                  >
                    Save name
                  </button>
                  <ActionError error={errorFor("rename")} className="basis-full" />
                </form>
              ) : (
                <p className="mt-3 text-xs text-(--muted-foreground-1)">
                  Owners and admins manage workspace settings. Room access and execution approvals
                  remain separate.
                </p>
              )}
            </div>}
            {activeTab === "settings" && workspaceId ? (
              <>
                <WorkspaceAiPanel
                  key={`${workspaceId}:${manager}`}
                  workspaceId={workspaceId}
                  canManage={manager}
                  managers={workspace.members.filter((item) => item.role !== "member").map((item) => item.userId).slice(0, 3)}
                  onChatWithEmployee={onChatWithEmployee}
                />
                <WorkspaceBillingCard sessionId="" sessionApiAvailable={false} workspaceId={workspaceId} canManage={manager} />
              </>
            ) : null}

            {/* People Tab (Members list) */}
            <div className={`${PANEL} ${activeTab === "people" ? "block" : "hidden"}`}>
              <div className="flex items-center justify-between border-b border-(--border-1) pb-3">
                <div>
                  <h2 className="text-sm font-semibold text-(--fg)">People</h2>
                  <p className="text-xs text-(--muted-foreground-1) mt-0.5">
                    Team members with access to this workspace
                  </p>
                </div>
                <span className="text-xs font-mono text-(--muted-foreground-1)">
                  {workspace.members.length} member{workspace.members.length === 1 ? "" : "s"}
                </span>
              </div>
              <p className="mt-2 text-xs text-(--muted-foreground-1)">
                Workspace membership does not automatically share private memory, app connections,
                or chat history. A workspace must retain at least one owner.
              </p>
              <ActionError error={memberOrphanError} />
              <ul className="mt-4 divide-y divide-(--border-1) border border-(--border-1) rounded-lg overflow-hidden">
                {workspace.members.map((member) => {
                  const lastOwner = member.role === "owner" && owners < 2;
                  const canManage =
                    workspace.membership.role === "owner" ||
                    (workspace.membership.role === "admin" && member.role === "member");
                  const canLeave = member.userId === workspace.membership.userId;
                  const rowError = errorFor(`member:${member.userId}`);
                  const label = memberLabel(member.userId);
                  const draftRole = draftRoles[member.userId];
                  const roleChanged = draftRole !== undefined && draftRole !== member.role;
                  return (
                    <li
                      key={member.userId}
                      className="flex min-w-0 flex-wrap items-center justify-between gap-3 p-3 bg-(--card)"
                    >
                      <div className="min-w-0">
                        <p className="break-all text-xs font-medium text-(--fg)" title={member.userId}>
                          {label}
                          {canLeave ? " (you)" : ""}
                        </p>
                        <p className="mt-0.5 font-mono text-[12px] text-(--muted-foreground-1) capitalize">
                          {member.role}
                          {lastOwner ? " · last owner" : ""}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {canManage ? (
                          <select
                            className={FIELD}
                            aria-label={`Role for ${label}`}
                            aria-describedby={rowError?.id}
                            value={draftRole ?? member.role}
                            disabled={busy || lastOwner}
                            onChange={(event) => {
                              const next = event.target.value as TeamWorkspaceRole;
                              setDraftRoles((previous) => ({ ...previous, [member.userId]: next }));
                            }}
                          >
                            {roles.map((role) => (
                              <option key={role} value={role}>
                                {role}
                              </option>
                            ))}
                          </select>
                        ) : null}
                        {canManage && roleChanged ? (
                          <button
                            type="button"
                            className={BUTTON_PRIMARY}
                            disabled={busy || lastOwner}
                            onClick={() => void requestMemberChange(member, draftRole)}
                            aria-label={`Save role for ${label}`}
                            aria-describedby={rowError?.id}
                          >
                            Save role
                          </button>
                        ) : null}
                        {canManage || canLeave ? (
                          <button
                            type="button"
                            className={canLeave ? BUTTON_SECONDARY : BUTTON_DANGER}
                            disabled={busy || lastOwner}
                            onClick={() => void requestMemberChange(member)}
                            aria-label={canLeave ? undefined : `Remove ${label}`}
                            aria-describedby={rowError?.id}
                          >
                            {canLeave ? "Leave workspace" : "Remove"}
                          </button>
                        ) : null}
                      </div>
                      <ActionError error={rowError} className="basis-full" />
                    </li>
                  );
                })}
              </ul>
            </div>

            {/* Invitations Tab (Invite teammate + pending list) */}
            {manager ? (
              <div className={`${PANEL} ${activeTab === "invitations" ? "block" : "hidden"}`}>
                <div className="border-b border-(--border-1) pb-3">
                  <h2 className="text-sm font-semibold text-(--fg)">Invite a teammate</h2>
                  <p className="text-xs text-(--muted-foreground-1) mt-0.5">
                    Each invitation is for one exact email address and works for 24 hours. Shiba emails
                    it when mail is set up, and always shows you a link to share.
                  </p>
                </div>
                <div className="mt-4">
                  <h3 className="text-xs font-medium text-(--fg)">What happens after you invite someone?</h3>
                  <ol className="mt-1.5 list-decimal space-y-0.5 pl-4 text-xs text-(--muted-foreground-1)">
                    <li>They open the invitation from the email or from the link you share.</li>
                    <li>They sign in, or create an account and confirm that email address.</li>
                    <li>They join this workspace with the role you chose.</li>
                  </ol>
                </div>
                {newAccountsOff ? (
                  <div className="mt-4 rounded-lg border border-(--border-1) bg-(--panel) p-4 text-xs text-(--muted-foreground-1)">
                    <p className="font-medium text-(--fg)">A new person cannot create an account yet.</p>
                    <p className="mt-1">
                      Shiba must send an email to confirm a new account, and email is not set up. The link works
                      only for a person who already has an account here.
                    </p>
                    <p className="mt-1">
                      To invite new people, ask the person who runs this Shiba to set up email. They set{" "}
                      <code className="font-mono wrap-anywhere">BETTER_AUTH_VERIFICATION_FROM</code> to a verified sender
                      address, and <code className="font-mono wrap-anywhere">BETTER_AUTH_URL</code> to an HTTPS address.
                    </p>
                  </div>
                ) : null}
                <form onSubmit={invite} className="mt-4 grid items-end gap-2.5 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
                  <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-xs font-medium text-(--fg)">
                    Teammate email
                    <input
                      type="email"
                      autoComplete="off"
                      className={FIELD}
                      value={email}
                      maxLength={254}
                      onChange={(event) => setEmail(event.target.value)}
                      placeholder="teammate@example.com"
                      aria-describedby={errorFor("invite")?.id}
                      required
                    />
                  </label>
                  <label className="flex flex-col gap-1.5 text-xs font-medium text-(--fg)">
                    Invitation role
                    <select
                      className={FIELD}
                      value={inviteRole}
                      onChange={(event) => setInviteRole(event.target.value as TeamWorkspaceRole)}
                    >
                      {roles.map((role) => (
                        <option key={role} value={role}>
                          {role}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="submit"
                    className={BUTTON_PRIMARY}
                    disabled={busy || !email.trim()}
                    aria-describedby={errorFor("invite")?.id}
                  >
                    Invite
                  </button>
                </form>
                <ActionError error={errorFor("invite")} />
                {/* A failed copy clears the link box, so its error renders outside it. */}
                <ActionError error={errorFor("copy")} />

                {createdLink ? (
                  <div className="mt-4 rounded-lg border border-(--border-1) bg-(--panel) p-4">
                    <p className="break-all text-xs font-medium text-(--fg)">
                      Invitation for {createdLink.email}
                    </p>
                    <p className="mt-1 text-[12px] text-(--muted-foreground-1)">
                      This link is shown only in this session and disappears when you change
                      workspace.
                    </p>
                    <label
                      htmlFor={`${errorIdBase}-invite-link`}
                      className="mt-3 block text-xs font-medium text-(--fg)"
                    >
                      Invitation link
                    </label>
                    <div className="mt-1.5 flex min-w-0 gap-2">
                      <input
                        id={`${errorIdBase}-invite-link`}
                        readOnly
                        className={`${FIELD} flex-1 font-mono`}
                        value={createdLink.url}
                        onFocus={(event) => event.currentTarget.select()}
                      />
                      <button
                        type="button"
                        className={BUTTON_PRIMARY}
                        disabled={busy}
                        onClick={copyLink}
                        aria-label="Copy invitation link"
                      >
                        <Copy className="size-3.5" aria-hidden="true" />
                        Copy
                      </button>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        className={BUTTON_SECONDARY}
                        disabled={busy}
                        onClick={() => setCreatedLink(null)}
                      >
                        Dismiss link
                      </button>
                    </div>
                  </div>
                ) : null}

                <div className="mt-5 pt-4 border-t border-(--border-1)">
                  <h3 className="text-xs font-medium text-(--fg) mb-2">Invitation activity</h3>
                  <ActionError error={invitationOrphanError} className="mb-2" />
                  {workspace.invitations && workspace.invitations.length > 0 ? (
                    <ul className="divide-y divide-(--border-1) border border-(--border-1) rounded-lg overflow-hidden">
                      {workspace.invitations.map((invitation) => {
                        const rowError = errorFor(`invitation:${invitation.invitationId}`);
                        return (
                          <li
                            key={invitation.invitationId}
                            className="flex min-w-0 flex-wrap items-center justify-between gap-3 p-3 bg-(--card)"
                          >
                            <div className="min-w-0">
                              <p className="break-all text-xs font-medium text-(--fg)">
                                {invitation.email}
                              </p>
                              <p className="mt-0.5 font-mono text-[12px] text-(--muted-foreground-1) capitalize">
                                {invitation.role} · {invitation.status}
                              </p>
                            </div>
                            {invitation.status === "pending" &&
                            (workspace.membership.role === "owner" || invitation.role === "member") ? (
                              <button
                                type="button"
                                className={BUTTON_DANGER}
                                disabled={busy}
                                onClick={() => revoke(invitation.invitationId)}
                                aria-label={`Revoke invitation for ${invitation.email}`}
                                aria-describedby={rowError?.id}
                              >
                                Revoke
                              </button>
                            ) : null}
                            <ActionError error={rowError} className="basis-full" />
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="text-xs text-(--muted-foreground-1) py-2">No invitations yet.</p>
                  )}
                </div>
              </div>
            ) : null}

            {/* Roles & Permissions Tab */}
            <div className={`${PANEL} ${activeTab === "roles" ? "block" : "hidden"}`}>
              <div className="border-b border-(--border-1) pb-3">
                <h2 className="text-sm font-semibold text-(--fg)">Roles & permissions</h2>
                <p className="text-xs text-(--muted-foreground-1) mt-0.5">
                  Built-in roles and access levels in Shiba workspaces
                </p>
              </div>
              <div className="mt-4 space-y-3">
                <div className="rounded-lg border border-(--border-1) p-3.5 bg-(--card)">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[12px] font-semibold bg-(--inverse) text-(--inverse-text)">
                      Owner
                    </span>
                    <span className="text-xs font-medium text-(--fg)">Full workspace control</span>
                  </div>
                  <p className="text-xs text-(--muted-foreground-1) mt-1">
                    Can rename workspace, invite any role, modify or remove admins and members, and delete/transfer ownership. Workspaces must have at least one owner.
                  </p>
                </div>
                <div className="rounded-lg border border-(--border-1) p-3.5 bg-(--card)">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[12px] font-semibold bg-blue-100 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300">
                      Admin
                    </span>
                    <span className="text-xs font-medium text-(--fg)">Team manager</span>
                  </div>
                  <p className="text-xs text-(--muted-foreground-1) mt-1">
                    Can invite members, change member roles, and remove members. Cannot modify owner accounts or rename the workspace.
                  </p>
                </div>
                <div className="rounded-lg border border-(--border-1) p-3.5 bg-(--card)">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[12px] font-semibold bg-(--panel) text-(--fg)">
                      Member
                    </span>
                    <span className="text-xs font-medium text-(--fg)">Standard collaborator</span>
                  </div>
                  <p className="text-xs text-(--muted-foreground-1) mt-1">
                    Can participate in team chats, view shared work, and leave the workspace. Cannot invite new users or edit roles.
                  </p>
                </div>
                <div className="rounded-lg border border-(--border-1) p-3.5 bg-(--card)">
                  <h3 className="text-xs font-medium text-(--fg)">Tool access is a separate decision</h3>
                  <p className="text-xs text-(--muted-foreground-1) mt-1">
                    Employee tool grants and exact-payload approvals are not inherited from a teammate’s role. Review each agent’s bounded capabilities explicitly.
                  </p>
                  {onOpenToolPolicy ? (
                    <button type="button" className={`${BUTTON_SECONDARY} mt-2`} onClick={onOpenToolPolicy}>
                      See what an employee may do
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          </>
        )}
      </div>
      </div>
    </section>
  );
}
