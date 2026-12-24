import type { EmailTemplateKind, EmailTemplateMeta, RenderedEmail } from "./types.js";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** One email, once. Both parts are made from it, because many mail programs show the HTML part only. */
interface Email {
  subject: string;
  /** The line that an inbox shows after the subject. */
  preview: string;
  title: string;
  before: string[];
  link: { label: string; url: string };
  /** What happens after the button, in order. */
  steps?: string[];
  after: string[];
  /** Why this person got the email, and what to do if it is a mistake. */
  footer: string;
}

/** The light colours of the dashboard. A mail program reads no CSS variables, and many drop a style sheet, so each element has its own. */
const COLOR = { page: "#f6f4f1", card: "#ffffff", border: "#e8e3dd", text: "#1d1513", muted: "#6a5f59", button: "#2f6fed", link: "#1d52bf" };
const FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
/** Mail programs that follow the dark setting get the Graphite colours. The others keep the light ones. */
const DARK = `@media (prefers-color-scheme:dark){.page{background:#101113!important}.card{background:#1a1b1e!important;border-color:#2c2e33!important}.text{color:#f4f5f7!important}.muted{color:#a9adb5!important}.link{color:#9dbdff!important}}`;

/** The app's own icon, from the address that sent the email. A mail program that blocks pictures shows the name beside it. */
function logo(url: string): string {
  if (!URL.canParse(url)) return "";
  return `<td width="36" style="padding-right:10px"><img src="${escapeHtml(new URL("/app/icon-192.png", url).href)}" width="36" height="36" alt="" style="display:block;border:0;border-radius:9px"></td>`;
}

function renderHtml({ subject, preview, title, before, link, steps = [], after, footer }: Email): string {
  const url = escapeHtml(link.url);
  const line = (text: string, style = `margin:0 0 16px;font-size:16px;line-height:24px;color:${COLOR.text}`, kind = "text") =>
    `<p class="${kind}" style="${style}">${escapeHtml(text)}</p>`;
  const small = `margin:0 0 8px;font-size:14px;line-height:21px;color:${COLOR.muted}`;
  const list = steps.length
    ? `<p class="text" style="margin:0 0 8px;font-size:14px;line-height:21px;font-weight:600;color:${COLOR.text}">What happens next</p><ol class="text" style="margin:0 0 20px;padding:0 0 0 22px;font-size:14px;line-height:21px;color:${COLOR.text}">${steps.map((step) => `<li style="margin:0 0 6px">${escapeHtml(step)}</li>`).join("")}</ol>`
    : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${escapeHtml(subject)}</title><style>${DARK}</style></head>
<body class="page" style="margin:0;padding:0;background:${COLOR.page}">
<div style="display:none;max-height:0;overflow:hidden">${escapeHtml(preview)}</div>
<table role="presentation" class="page" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${COLOR.page};${FONT}"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;text-align:left">
<tr><td style="padding:0 4px 16px"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>${logo(link.url)}<td class="text" style="font-size:18px;font-weight:700;color:${COLOR.text}">Shiba</td></tr></table></td></tr>
<tr><td class="card" style="padding:32px 28px 20px;background:${COLOR.card};border:1px solid ${COLOR.border};border-radius:14px">
<h1 class="text" style="margin:0 0 16px;font-size:24px;line-height:31px;font-weight:700;color:${COLOR.text};overflow-wrap:anywhere">${escapeHtml(title)}</h1>
${before.map((text) => line(text, `margin:0 0 16px;font-size:16px;line-height:24px;color:${COLOR.text};overflow-wrap:anywhere`)).join("")}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 28px"><tr><td align="center" bgcolor="${COLOR.button}" style="border-radius:8px;background:${COLOR.button};mso-padding-alt:13px 24px"><a href="${url}" style="display:inline-block;padding:13px 24px;font-size:16px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px">${escapeHtml(link.label)}</a></td></tr></table>
${list}${after.map((text) => line(text, small, "muted")).join("")}
<p class="muted" style="margin:16px 0 8px;font-size:13px;line-height:19px;color:${COLOR.muted}">The button does not work? Open this link:<br><a class="link" href="${url}" style="color:${COLOR.link};word-break:break-all">${url}</a></p>
</td></tr>
<tr><td style="padding:16px 4px 0">${line(footer, `margin:0;font-size:13px;line-height:19px;color:${COLOR.muted}`, "muted")}</td></tr>
</table></td></tr></table></body></html>`;
}

function compose(email: Email): RenderedEmail {
  const { subject, title, before, link, steps = [], after, footer } = email;
  return {
    subject,
    text: [
      title,
      ...before,
      `${link.label}:\n${link.url}`,
      ...(steps.length ? [`What happens next:\n${steps.map((step, index) => `${index + 1}. ${step}`).join("\n")}`] : []),
      ...after,
      footer,
    ].join("\n\n"),
    html: renderHtml(email),
  };
}

const ONE_HOUR = "The link works for one hour.";

export function renderEmailTemplate(kind: EmailTemplateKind, meta: EmailTemplateMeta): RenderedEmail {
  const url = meta.url ?? "";
  switch (kind) {
    case "verification": {
      // Somebody else can start a sign-up with this address, so the email names the invitation that the account belongs to.
      const workspace = meta.workspaceName;
      const invitation = workspace ? `the invitation${meta.inviter ? ` of ${meta.inviter}` : ""} to join ${workspace}` : "an invitation to a workspace";
      return compose({
        subject: "Confirm your email address for Shiba",
        preview: "One more step, and your workspace opens.",
        title: "Confirm your email address",
        before: [`You made a Shiba account with ${invitation}. Confirm that this email address is yours.`],
        link: { label: "Confirm email address", url },
        after: ["Then sign in, and your workspace opens.", `${ONE_HOUR} If it is too old, sign in to get a new one.`],
        footer: "If you did not make this account, or do not know this workspace, do not press the button. Nobody can use the account before the address is confirmed.",
      });
    }
    case "bootstrap_verification":
      return compose({
        subject: "Confirm your Shiba dashboard email",
        preview: "Open the link, then choose Confirm email.",
        title: "Confirm your dashboard email",
        before: ["You asked to confirm the email address of your Shiba dashboard account. Open the page, then choose Confirm email."],
        link: { label: "Open the page", url },
        after: [`${ONE_HOUR} It does not create an account, sign you in, or change your permissions.`],
        footer: "If you did not ask for this, ignore this email.",
      });
    case "password_reset":
      return compose({
        subject: "Reset your Shiba password",
        preview: "Choose a new password. The link works for one hour.",
        title: "Choose a new password",
        before: ["You asked for a new password for your Shiba account."],
        link: { label: "Reset password", url },
        after: [ONE_HOUR],
        footer: "If you did not ask for this, ignore this email. Your password stays the same.",
      });
    case "workspace_invitation": {
      const workspace = meta.workspaceName ?? "a workspace";
      return compose({
        subject: `Invitation to join ${workspace} on Shiba`,
        preview: "Make your account and open the workspace. The link works for 24 hours.",
        title: `Join ${workspace} on Shiba`,
        before: [
          meta.inviter ? `${meta.inviter} invited you to join ${workspace} on Shiba.` : `You were invited to join ${workspace} on Shiba.`,
          "Shiba gives a company AI employees. They write plans and drafts, and wait for a person's yes before they do anything outside Shiba.",
        ],
        link: { label: "Accept invitation", url },
        steps: ["Make your account.", "Confirm your email address with the email that comes next.", "Sign in, and the workspace opens."],
        after: ["If you have an account, sign in with it.", "The link works for 24 hours, and only for the email address that got this email."],
        footer: "If you did not expect this invitation, ignore this email.",
      });
    }
    case "guest_invitation": {
      const inviter = meta.inviter ?? "Somebody", item = meta.itemName ?? "an item";
      return compose({
        subject: `${inviter} shared "${item}" with you`,
        preview: "Open it with the link. You need no account. The link works for 7 days.",
        title: `Open "${item}"`,
        before: [`${inviter} shared "${item}" with you on Shiba. You can read it. You cannot change it.`],
        link: { label: "Open", url },
        after: ["You need no account.", "The link works for 7 days. Everybody who has the link can open it, so do not forward this email."],
        footer: "If you do not know this person, ignore this email.",
      });
    }
    default: {
      const _exhaustive: never = kind;
      throw new Error(`Unknown email template: ${String(_exhaustive)}`);
    }
  }
}

export type { EmailTemplateKind, EmailTemplateMeta, RenderedEmail } from "./types.js";
