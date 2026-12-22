---
title: Hosted pages
description: Host a small website, dashboard or report at a Shiba link. It stays private until an owner or admin approves the exact files to share.
---

A hosted page is a small static website that opens at a Shiba link. Use one for a dashboard, a report or a small tool that your team needs to open. An employee can build it, or you can upload the files.

Every page starts private to the members of its workspace. You can also share a page with anyone who has the link. A member asks, and a workspace owner or admin approves the exact files.

Hosted pages are off by default. The person who hosts Shiba turns them on with `SHIBA_HOSTED_PAGES=1`. See [Set up hosted pages](#set-up-hosted-pages).

## Create a page

1. Open **Files → Pages**.
2. Under **New page**, enter a title.
3. Choose the files. One of them must be `index.html`.
4. Select **Create page**. The preview opens.

The file picker takes files, not folders, so every file goes at the top level. To use folders, ask an employee to build the page, or use the [API](#api).

An employee in your personal workspace can also build the page for you. **Tool policy** is not available for team employees yet. Give the employee **Save hosted page previews** in **Tool policy**, then ask for the page. By default, you approve each set of files before Shiba saves it.

### File types and limits

| What | Limit |
| --- | --- |
| File types | `.html`, `.htm`, `.css`, `.js`, `.mjs`, `.json`, `.csv`, `.txt`, `.md`, `.svg`, `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.ico`, `.woff`, `.woff2` |
| Files in one version | 50 |
| Size of one file | 2 MiB |
| Size of one version | 5 MiB |
| Versions of one page | The last 20, plus any that is in preview, public or waiting for approval |
| Pages in one workspace | 100 |
| File paths | Up to 200 characters and 8 levels. Letters, digits, `.`, `_` and `-` only. No spaces, hidden files or `..`. |

A page can load only its own files. The browser blocks scripts, styles, fonts and data from other sites. Put everything that the page needs in its files, and use relative links.

## Update a page

Each save makes a new numbered version. Members see one version, called the **preview**. At most one version is public. You can change the preview while the public link still shows the approved version.

| Action | Who can do it |
| --- | --- |
| Open the preview | Every member of the workspace |
| **Request public link** | Every member of the workspace |
| **Upload new version** or **Use as preview** | The person who created the page, an owner or an admin |
| **Unpublish** or **Delete** | The person who created the page, an owner or an admin |
| **Approve public link** or **Reject** | An owner or an admin |

In your personal scope, only you see your pages.

**Delete** removes every version and the public link. You cannot undo it.

### Send the page to a member

Send the address `/p/<pageId>/` on your Shiba host. A person who is not signed in goes to the sign-in page first.

**Warning:** Do not send the address that the browser shows after the page opens. That address starts with `/p/v/`. For up to one hour, anyone who has it can read the page without signing in.

## Share a page with anyone

1. A member selects **Request public link** on one version. The request expires after 24 hours.
2. An owner or admin opens the page and checks the preview and the list of files.
3. They tick **I reviewed the preview and these files** and select **Approve public link**.
4. Select **Copy public link** and send it.

The preview can show a different version from the one in the request. Look for the **Preview** label in **Versions**. If it is on another version, select **Use as preview** on the requested version before you approve.

The public link shows only the approved version. A later upload does not change it. To update it, request and approve the new version. The link stays the same.

In your personal scope, you approve your own request. Your account must be in `DASHBOARD_APPROVERS`.

To stop sharing, select **Unpublish**. The link stops at once. If you publish again, the page gets a new link.

A team workspace also has a rule that allows or stops all public page links. The rule allows them by default. The app cannot show it yet, because **Settings → Sharing** does not open in a team workspace. To stop one page now, use **Unpublish**.

## Set up hosted pages

This part is for the person who hosts Shiba.

| Setting | What it does |
| --- | --- |
| `SHIBA_HOSTED_PAGES` | `1` turns on hosted pages. The default is `0`. |
| `PAGES_HOST` | Optional. A separate host name for page files, such as `pages.example.com`. |
| `WORKER_HOSTNAME` | Your own Shiba host name. It must be correct when you use `PAGES_HOST`. If not, the preview in Shiba stays blank. |

### Use a separate host

We recommend a separate host. Page code then runs on a different host from Shiba, in addition to the limits below.

1. Send a host name to the same Worker.
2. Set `PAGES_HOST` to that host name. Do not use your Shiba host name. Shiba ignores that value.

Shiba then serves page files only on that host. It redirects page links from the main host. Every other path on the pages host returns 404.

### If you use Cloudflare Access

Access blocks visitors who are not signed in. Public links then do not work on the host that it protects. Do one of these:

- Use a `PAGES_HOST` that Access does not cover.
- Add an Access bypass for `/p/s/*` and `/p/v/*`. The token in each link then protects the page.

## How Shiba isolates a page

Treat the code in a page as untrusted. An employee or a member wrote it, and it can run scripts. Shiba limits it in these ways:

- **No access to your session.** Each page runs in a browser sandbox. It cannot read Shiba cookies or storage, or call the Shiba API as you.
- **No access to other sites.** The page can load only its own files. Forms, frames and plugins are blocked. Other sites cannot show a public page in a frame.
- **No search results.** Each file tells search engines not to index it.
- **Links with tokens.** A member link lasts one hour. Shiba checks on every file that the member who opened it is still in the workspace. A public link lasts until someone unpublishes the page.

The main response headers are:

| Header | Value |
| --- | --- |
| `Content-Security-Policy` | `sandbox allow-scripts` without `allow-same-origin`, plus rules that allow only the page's own files |
| `Access-Control-Allow-Origin` | `*`, without credentials, so that the page can read its own data files |
| `Referrer-Policy` | `no-referrer` |
| `Cache-Control` | `private, no-store` |
| `X-Robots-Tag` | `noindex, nofollow` |

## The `publish_page` tool

An employee uses `publish_page` to save a page. It saves a private version only. It never makes a page public.

- **Permission:** scope `knowledge:write`, resource `workspace`, default level **Ask**.
- **Size:** up to 1,000,000 characters of file content in one call. Upload larger pages in **Files → Pages**.
- **Existing pages:** the employee can add a version only if the member it acts for can change that page.
- **Direct MCP calls:** Shiba refuses them. The tool works only through an employee.

## API

These routes need a signed-in Shiba session. Send the `X-Shiba-Workspace` header for a team workspace. Shiba refuses API keys and agent tokens.

| Method and path | Body | What it does |
| --- | --- | --- |
| `GET /api/pages` | None | Lists pages. Says if you can approve and if public links are allowed. |
| `POST /api/pages` | `{ title, files }` | Creates a page. |
| `GET /api/pages/:pageId` | None | Reads a page with its versions and requests. |
| `DELETE /api/pages/:pageId` | None | Deletes the page. |
| `POST /api/pages/:pageId/versions` | `{ files, title? }` | Saves a new version and makes it the preview. |
| `POST /api/pages/:pageId/preview` | `{ version }` | Chooses the preview version. |
| `POST /api/pages/:pageId/publish-requests` | `{ version }` | Requests a public link. A new request cancels the one that is waiting. |
| `POST /api/pages/:pageId/publish-requests/:requestId` | `{ approved, reviewed: true, expectedManifestSha256 }` | Approves or rejects a request. Owner or admin only. |
| `POST /api/pages/:pageId/unpublish` | `{}` | Removes the public link. |

Each file is `{ path, content, encoding? }`. Set `encoding` to `utf8` (the default) or `base64`. For `expectedManifestSha256`, send the `manifestSha256` value of the request that you reviewed. Shiba refuses the approval if the two values differ.

## Not available yet

- A data store for each page. Keep data in a JSON file in the page.
- A custom domain for one page.
- Visitor numbers for a page.
- Page requests in **Needs you** or **Approvals**. An owner or admin must open the page to see a request.

## Related

- [Files and revisions](/docs/artifacts/): get files from a task and review them.
- [Create images, videos and documents](/docs/media-generation/): make a page in Chat.
- [Employee access](/docs/permissions/): give an employee the right tools.
- [Self-hosting](/docs/self-hosting/): set up and deploy Shiba.
