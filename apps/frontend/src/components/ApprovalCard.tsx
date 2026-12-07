// ApprovalCard — the sacred approval gate UI. waiting-approval tool calls
// surface this card with Approve/Reject wired to chat.addToolApprovalResponse
// via the parent's onDecideApproval. Never auto-approve; never hide.
import { useRef, useState, type JSX } from "react";
import { Ban, Check } from "lucide-react";
import type { PendingApproval } from "../ui-helpers";
import { Tooltip } from "./Tooltip";
import { ShibaMark } from "./ShibaMark";

export interface ApprovalCardProps {
  approval: PendingApproval;
  decided: boolean;
  /** The boolean outcome of the decision, when known — shown after the
   *  buttons settle so the card reads as a resolved record, not a dead form. */
  decision?: boolean;
  onDecideApproval: (approvalId: string, approved: boolean) => void;
  /** Agent requesting the approval — the orchestrator instance driving the chat. */
  agentName?: string;
  /** Frozen composer flag. The tool-call JSON may omit it. */
  reviewAfterPublish?: boolean;
  conflict?: { actorId: string; branch: string; repo: string; runId: string } | null;
  onClaimChoice?: (choice: "queue" | "new_branch" | "cancel") => void;
}

export function ApprovalCard({ approval, decided, decision, onDecideApproval, agentName, reviewAfterPublish, conflict, onClaimChoice }: ApprovalCardProps): JSX.Element {
  const videoGeneration = approval.tool === "generate_video";
  const screenInput = ["screen_click", "screen_type", "screen_key"].includes(approval.tool);
  const browserSignIn = approval.tool === "browser_sign_in";
  const secretRequest = approval.tool === "browser_request_secret";
  const input = typeof approval.input === "object" && approval.input !== null && !Array.isArray(approval.input)
    ? approval.input as Record<string, unknown> : {};
  const loginId = typeof input.loginId === "string" ? input.loginId : undefined;
  const secretLabel = typeof input.label === "string" ? input.label : "Requested secret";
  const secretOrigin = typeof input.origin === "string" ? input.origin : undefined;
  const secretKind = typeof input.kind === "string" ? input.kind : "secret";
  const [secretValue, setSecretValue] = useState("");
  const [secretBusy, setSecretBusy] = useState(false);
  const [secretError, setSecretError] = useState<string | null>(null);
  const loginLabel = typeof input.loginLabel === "string" ? input.loginLabel : typeof input.label === "string" ? input.label : undefined;
  const rawTestCommand = input.testCommand;
  const testCommand =
    Array.isArray(rawTestCommand) &&
    rawTestCommand.length > 0 &&
    rawTestCommand.every((part): part is string => typeof part === "string" && part.length > 0)
      ? rawTestCommand.join(" ")
      : undefined;
  // Only a sandbox coding run may say "sandbox"; a local run executes on the operator's machine.
  const sandboxRun = approval.tool === "delegate_coding_task" && input.runtime !== "local";
  // The decided buttons become disabled, so focus moves to the result line to keep the keyboard place.
  const statusRef = useRef<HTMLDivElement>(null);
  const decide = (approved: boolean) => {
    onDecideApproval(approval.approvalId, approved);
    statusRef.current?.focus();
  };
  const approve = async () => {
    if (!secretRequest) {
      decide(true);
      return;
    }
    if (!secretValue || secretBusy) {
      setSecretError("Enter the requested secret before approving.");
      return;
    }
    setSecretBusy(true);
    setSecretError(null);
    try {
      const response = await fetch("/api/browser-secret-requests", {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toolCallId: approval.toolCallId, secret: secretValue }),
      });
      if (!response.ok) throw new Error(response.status === 409 ? "This secret request expired. Ask Shiba to request it again." : "The secret could not be sealed.");
      setSecretValue("");
      decide(true);
    } catch (error) {
      setSecretError(error instanceof Error ? error.message : "The secret could not be sealed.");
    } finally {
      setSecretBusy(false);
    }
  };

  const reject = async () => {
    if (!secretRequest) {
      decide(false);
      return;
    }
    if (secretBusy) return;
    setSecretBusy(true);
    setSecretError(null);
    try {
      const response = await fetch(`/api/browser-secret-requests?toolCallId=${encodeURIComponent(approval.toolCallId)}`, { method: "DELETE", credentials: "same-origin", cache: "no-store" });
      if (!response.ok) throw new Error("The secret request could not be discarded. Try again.");
      setSecretValue("");
      decide(false);
    } catch (error) {
      setSecretError(error instanceof Error ? error.message : "The secret request could not be discarded. Try again.");
    } finally {
      setSecretBusy(false);
    }
  };

  return (
    <div className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-1)] bg-[var(--card)] shadow-[var(--shadow-card)]">
      <div ref={statusRef} tabIndex={-1} className="flex min-h-10 items-center border-b border-[var(--border-1)] bg-[var(--panel)] px-4 text-[12px] text-[var(--muted-foreground-2)] outline-none focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ring)]" role="status">
        {decided && decision !== undefined
          ? decision ? browserSignIn ? "Approved — saved sign-in permitted" : videoGeneration ? "Approved — paid video generation permitted" : screenInput ? "Approved — screen input permitted" : sandboxRun ? "Approved. The sandbox is starting." : "Approved. Work is starting." : "Rejected. This can't be undone."
          : decided ? "Decision recorded" : "Waiting for your approval"}
      </div>
      <div className="p-4 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <div className="font-mono font-semibold text-[15px] tracking-[-0.01em] text-[var(--fg)] flex items-center gap-2 min-w-0">
          <span className="shrink-0">
            <ShibaMark className="size-5" label="Shiba Guard" />
          </span>
          <span className="truncate">{browserSignIn ? "Confirm saved sign-in" : secretRequest ? "Enter masked secret" : approval.tool}</span>
        </div>
        {decided && decision !== undefined ? (
          <span className={`text-[12px] font-medium tabular-nums border px-2 py-0.5 rounded-[var(--radius-button)] shrink-0 ${
            decision
              ? "bg-[color-mix(in_oklch,var(--success)_15%,transparent)] border-[color-mix(in_oklch,var(--success)_30%,transparent)] text-[var(--success-fg)]"
              : "bg-[var(--destructive-soft)] border-[var(--destructive)] text-[var(--destructive)]"
          }`}>
            {decision ? "Approved" : "Rejected"}
          </span>
        ) : (
          <span className="text-[12px] font-medium tabular-nums bg-[color-mix(in_oklch,var(--warning-fg)_15%,transparent)] border border-[color-mix(in_oklch,var(--warning-fg)_30%,transparent)] text-[var(--warning-fg)] px-2 py-0.5 rounded-[var(--radius-button)] shrink-0">
            {decided ? "Decision recorded" : "Needs approval"}
          </span>
        )}
      </div>

      {agentName !== undefined ? (
        <p className="text-[12px] font-mono text-[var(--muted-foreground-2)] truncate -mt-2">via {agentName}</p>
      ) : null}

      {!decided ? (
        <p className="text-xs font-medium text-[var(--fg)]">Nothing runs until you approve.</p>
      ) : null}

      {!browserSignIn && testCommand !== undefined ? (
        <p className="text-[12px] font-mono text-[var(--muted-foreground-2)]">
          <span className="font-semibold text-[var(--fg)]">Tests:</span> {testCommand}
        </p>
      ) : null}

      {!browserSignIn && (approval.computer ?? input.computer === true) ? <p className="text-xs font-medium text-[var(--fg)]">Uses a cloud computer</p> : null}

      {conflict ? (
        <div className="border border-[var(--warning)] bg-[var(--warning-subtle)] p-3 text-sm" role="status">
          <p>{conflict.actorId} is already working on `{conflict.branch}` in {conflict.repo} (task {conflict.runId}).</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="min-h-11 border px-3" onClick={() => onClaimChoice?.("queue")}>Queue after it</button>
            <button type="button" className="min-h-11 border px-3" onClick={() => onClaimChoice?.("new_branch")}>Use a new branch</button>
            <button type="button" className="min-h-11 border px-3" onClick={() => onClaimChoice?.("cancel")}>Cancel</button>
          </div>
        </div>
      ) : null}

      {browserSignIn ? (
        <div className="space-y-1 break-words border border-[var(--border-1)] bg-[var(--card)] p-3 text-xs">
          {loginLabel ? <p className="font-semibold text-[var(--fg)]">{loginLabel}</p> : null}
          {loginId ? <p className="text-[var(--ink-2)]">Login ID: <code>{loginId}</code></p> : null}
        </div>
      ) : secretRequest ? (
        <div className="space-y-3 break-words border border-[var(--border-1)] bg-[var(--card)] p-3 text-xs">
          <div>
            <p className="font-semibold text-[var(--fg)]">{secretLabel}</p>
            {secretOrigin ? <p className="mt-1 text-[var(--ink-2)]">Exact site: <code>{secretOrigin}</code> · {secretKind}</p> : null}
          </div>
          <label className="grid gap-1 text-xs text-[var(--ink-2)]">Masked secret
            <input type="password" value={secretValue} disabled={decided || secretBusy} autoComplete="new-password" spellCheck={false}
              onChange={(event) => { setSecretValue(event.target.value); setSecretError(null); }}
              className="min-h-11 border border-[var(--border-1)] bg-[var(--panel)] px-3 text-sm text-[var(--fg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ring)]" />
          </label>
          {secretError ? <p role="alert" className="text-xs text-[var(--destructive-fg)]">{secretError}</p> : null}
        </div>
      ) : <pre className="whitespace-pre-wrap font-mono text-xs text-[var(--muted-foreground-2)] bg-[var(--card)] p-3 rounded-[var(--radius-button)] border border-[var(--border-1)] max-h-56 overflow-auto">
        {typeof approval.input === "string"
          ? approval.input
          : JSON.stringify(approval.input, null, 2)}
      </pre>}

      {!browserSignIn && (reviewAfterPublish || input.reviewAfterPublish === true) ? (
        <p className="text-xs text-[var(--fg)] leading-relaxed">
          After the PR opens, a read-only review will run and Shiba will post its findings as a PR review.
        </p>
      ) : null}

      <p className="text-xs text-[var(--muted-foreground-2)] leading-relaxed">
        {secretRequest
          ? "Enter the value here, not in Chat. It is encrypted inside the browser-secret request, bound to the exact site, and used once for the requested field. Reject to discard it."
          : browserSignIn
          ? "Approve to use this saved login in the current browser on its approved site. The password and one-time code stay out of Chat. Reject to cancel this sign-in attempt."
          : videoGeneration
          ? "Approve to generate this video using your connected provider. This spends money on that provider account. Reject to cancel before generation starts."
          : screenInput ? "Approve this input on the running cloud computer. Reject to leave the screen unchanged."
          : sandboxRun
          ? "Approve to run this in an isolated sandbox with the payload above. Reject to cancel — no container starts."
          : "Approve to run this with the payload above. Reject to cancel — nothing runs."}
      </p>

      <div className="flex flex-wrap items-center gap-3 pt-1">
        <Tooltip content={browserSignIn ? "Approve this saved sign-in" : videoGeneration ? "Approve paid video generation" : "Approve tool execution inside isolated container"} side="top">
          <button
            type="button"
            className="bg-[var(--primary)] hover:bg-[var(--accent-hover)] text-[var(--primary-text)] font-medium min-h-11 min-w-11 px-4 rounded-lg transition-colors disabled:opacity-60 text-sm flex items-center gap-1.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
            disabled={decided || secretBusy}
            onClick={() => void approve()}
          >
            <Check aria-hidden="true" className="w-4 h-4" strokeWidth={2.5} />
            <span>{secretBusy ? "Sealing…" : decided && decision === true ? "Approved" : secretRequest ? "Seal and approve" : "Approve"}</span>
          </button>
        </Tooltip>

        <Tooltip content={browserSignIn ? "Reject this saved sign-in" : "Reject tool execution and cancel operation"} side="top">
          <button
            type="button"
            className="bg-[var(--secondary)] hover:bg-[var(--secondary-hover)] text-[var(--fg)] font-medium min-h-11 min-w-11 px-4 rounded-lg transition-colors disabled:opacity-60 text-sm flex items-center gap-1.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
            disabled={decided || secretBusy}
            onClick={() => void reject()}
          >
            <Ban aria-hidden="true" className="w-4 h-4" strokeWidth={2.5} />
            <span>{decided && decision === false ? "Rejected" : "Reject"}</span>
          </button>
        </Tooltip>
      </div>
      </div>
    </div>
  );
}
