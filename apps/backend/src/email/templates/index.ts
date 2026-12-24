import type { EmailTemplateKind, EmailTemplateMeta, RenderedEmail } from "./types.js";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function wrapHtml(body: string): string {
  return `<!doctype html><html><body style="font-family:system-ui,sans-serif;line-height:1.5;color:#111">${body}</body></html>`;
}

/** One list of sentences for both parts, because most mail programs show the HTML part only. */
function compose(subject: string, before: string[], link: { label: string; url: string }, after: string[]): RenderedEmail {
  const paragraphs = (lines: string[]) => lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("");
  return {
    subject,
    text: [...before, `${link.label}:`, link.url, ...after].join("\n\n"),
    html: wrapHtml(`${paragraphs(before)}<p><a href="${escapeHtml(link.url)}">${escapeHtml(link.label)}</a></p>${paragraphs(after)}`),
  };
}

export function renderEmailTemplate(kind: EmailTemplateKind, meta: EmailTemplateMeta): RenderedEmail {
  const url = meta.url ?? "";
  switch (kind) {
    case "verification":
      return compose(
        "Confirm your email address for Shiba",
        ["You made a Shiba account with an invitation to a workspace. Confirm that this email address is yours."],
        { label: "Confirm email address", url },
        [
          "Then sign in, and your workspace opens.",
          "The link works for one hour. If it is too old, sign in to get a new one.",
          "If you did not make this account, ignore this email. Nobody can use the account before you confirm it.",
        ],
      );
    case "bootstrap_verification":
      return compose(
        "Verify your Shiba dashboard email",
        ["You asked to verify the email address of your Shiba dashboard account. Open this link, then choose Confirm email."],
        { label: "Open verification", url },
        [
          "The link works for one hour. It does not create an account, sign you in, or change your permissions.",
          "If you did not ask for it, ignore this email.",
        ],
      );
    case "password_reset":
      return compose(
        "Reset your Shiba password",
        ["You asked for a new password for your Shiba account."],
        { label: "Reset password", url },
        ["The link works for one hour. If you did not ask for it, ignore this email. Your password stays the same."],
      );
    case "workspace_invitation": {
      const workspace = meta.workspaceName ?? "a workspace";
      return compose(
        `Invitation to join ${workspace} on Shiba`,
        [
          meta.inviter ? `${meta.inviter} invited you to join ${workspace} on Shiba.` : `You were invited to join ${workspace} on Shiba.`,
          "Shiba gives a company AI employees. They write plans and drafts, and wait for a person's yes before they do anything outside Shiba.",
        ],
        { label: "Accept invitation", url },
        [
          "The link opens a form. Make your account, and confirm your email address with the email that comes next. Then sign in, and the workspace opens. If you have an account, sign in with it.",
          "The link works for 24 hours, and only for the email address that got this email.",
          "If you did not expect this invitation, ignore this email.",
        ],
      );
    }
    default: {
      const _exhaustive: never = kind;
      throw new Error(`Unknown email template: ${String(_exhaustive)}`);
    }
  }
}

export type { EmailTemplateKind, EmailTemplateMeta, RenderedEmail } from "./types.js";