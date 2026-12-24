/** The server found no current account with a verified email for this sign-in, or could not check. */
export const NATIVE_SESSION_REQUIRED = "workspace_native_session_required";
/** Error codes that get their own sentence. */
const EXPLAINED_CODES = new Map([
  [NATIVE_SESSION_REQUIRED, "Workspace app sharing requires a verified email sign-in. Open the Apps page to see your next step."],
  ["workspace_consent_unconfirmed", "The sign-in did not start. Try again."],
  ["workspace_disconnect_check_failed", "We could not check the old account. Try again in a moment."],
  ["workspace_disconnect_requires_inspection", "This account was connected in another way. Ask the person who runs your Shiba to remove it."],
  ["workspace_disconnect_revocation_pending", "The account was removed. The app may take a little longer to end its sign-in. Check again in a few minutes."],
]);
export class WorkspaceIntegrationRequestError extends Error {
  constructor(public readonly status: number, public readonly code?: string) {
    super(EXPLAINED_CODES.get(code ?? "")
      ?? ([401, 403, 404].includes(status) ? "Workspace access or permission changed. Refresh before continuing."
      : status === 409 ? "This account or grant changed. Refresh and review its current version."
      : status === 429 ? "This account was checked moments ago. Wait a minute and try again."
      : status === 503 ? "Workspace apps are unavailable. Ask the operator to check the integration service."
      : "The workspace app request could not be verified."));
  }
}
