---
title: Hosted pages
description: Let AI employees and members host small static sites, dashboards and reports at a Shiba link, private by default and public only after an owner or admin approves the exact files.
---

A hosted page is a small static website, such as a dashboard, a report or a one-off tool, that lives in your workspace and opens at a Shiba link. An AI employee can build one with the `publish_page` tool, or a member can upload the files. Every page starts **private to workspace members**. Sharing it with anyone who has the link takes a separate request and an approval from a workspace owner or admin, who sees exactly which files will go public.

Hosted pages are off unless the deployment sets `SHIBA_HOSTED_PAGES=1`.

## What a page is

- A set of files: `index.html` at the root, plus any `.css`, `.js`, `.mjs`, `.json`, `.csv`, `.txt`, `.md`, `.svg`, image (`.png`, `.jpg`, `.gif`, `.webp`, `.ico`) or font (`.woff`, `.woff2`) files it uses.
- Up to 50 files, 2 MiB per file and 5 MiB per version. Paths are plain folder and file names: no `..`, no leading `/`, no backslashes, no percent-encoding, no hidden files.
- Every save makes a new numbered **version**. A page keeps its last 20 versions, plus any version that is the preview, the public version or waiting for approval.
- One version is the **preview** members see. At most one version is **public**. They can differ, so you can keep working on a page while an approved version stays on the public link.

Files are stored in the deployment's file storage under the workspace. A page's JSON data, if it has any, is a file in the version; there is no per-page database.

## Where to find pages

Open **Files → Pages**. In a team workspace every member sees every page in it; in your personal scope you see only your own.

From a page you can:

- See the preview in a sandboxed frame.
- Upload a new version, or pick an older version as the preview.
- **Request public link** for a version.
- As an owner or admin, review a request and approve or reject it.
- **Copy public link**, **Unpublish** or **Delete** (the page's creator, or an owner or admin).

A member can open a page directly at `/p/<pageId>/`. Signed-out visitors are sent to sign in first and come back to the page afterwards.

## Publishing to anyone with the link

1. A member chooses **Request public link** on one version. The request freezes a digest of that version's file list (each path, type, size and SHA-256).
2. An owner or admin opens the page, checks the preview and the file list, ticks that they reviewed it, and approves. The approval carries the digest they saw; if the request now names anything else, it is refused.
3. The page gets a link of the form `/p/s/<token>/`. It serves only the approved version. Later uploads never change it until a new request is approved.

In your personal scope there is no workspace owner, so the approver is you, and only if your account is listed in `DASHBOARD_APPROVERS`.

**Unpublish** removes the link at once; publishing again later creates a new link. Deleting a page removes every version and the link. Requests expire after 24 hours. If a team's **Public links** sharing setting is turned off, requests are refused and existing page links stop working until it is turned back on.

## The `publish_page` tool

`publish_page` saves a new private preview version: either a new page, or a new version of a page the acting member may change. It never makes anything public; its result tells the employee that a person has to request and approve a public link.

- Scope `knowledge:write`, grant resource `workspace`, default level **Ask**, so each exact set of files needs approval before it is saved.
- One call carries at most 1,000,000 characters of file content, because the approved arguments are stored with the approval. Upload larger pages from **Files → Pages**.
- Remote scripts, styles and fetches are blocked on served pages, so the employee should inline or bundle everything and use relative links.
- It works only through an approved employee dispatch; a direct `/mcp` call is refused.

## How pages are isolated

Page code is untrusted: an employee or member wrote it, and it may run scripts. Shiba keeps it away from the dashboard in two layers.

**Headers on every page file.** Each file is served with:

- `Content-Security-Policy: sandbox allow-scripts` without `allow-same-origin`. Scripts run, but the browser gives the page an opaque origin, so it cannot read dashboard cookies or storage, register a service worker, or make credentialed calls to Shiba's API.
- A content policy that limits scripts, styles, images, fonts and `fetch` to the page's own files, blocks forms, frames, plugins and `<base>`, and (for public links) blocks other sites from framing the page.
- `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cache-Control: private, no-store`, `X-Robots-Tag: noindex`, and `Access-Control-Allow-Origin: *` without credentials, so the page can read its own data files but nothing can read them with a cookie.

**Token links, not cookies.** A sandboxed page's own file requests may not carry the dashboard cookie, so page files never read a session. When a member opens `/p/<pageId>/`, Shiba checks their session and membership once, then redirects to `/p/v/<token>/`: a view link that expires after an hour and re-checks their membership on every file. Public links use `/p/s/<token>/`. A request can only name a file in that version's file list.

**A separate host (recommended).** Set `PAGES_HOST` to a hostname that routes to the same Worker, for example `pages.example.com`. Page files are then served only on that host, which gives pages a real origin of their own on top of the headers above; requests for page files on the dashboard host are redirected there, and every other path on the pages host answers 404. Leave `PAGES_HOST` empty to serve pages from the dashboard host with the headers alone.

If Cloudflare Access protects your dashboard host, anonymous visitors cannot reach `/p/s/` links on it. Use a `PAGES_HOST` that Access does not cover, or add an Access bypass for `/p/s/*` and `/p/v/*`; both paths are guarded by their tokens.

## API

All routes need a signed-in dashboard session and the usual `X-Shiba-Workspace` header for a team workspace. API keys and agent tokens are refused.

- `GET /api/pages`: list pages, whether you can approve, and whether public links are allowed.
- `POST /api/pages` `{ title, files }`: create a page. Each file is `{ path, content, encoding? }` with `encoding` `utf8` (default) or `base64`.
- `GET` or `DELETE /api/pages/:pageId`: read the page with its versions and requests, or delete it.
- `POST /api/pages/:pageId/versions` `{ files, title? }`: save a new version and make it the preview.
- `POST /api/pages/:pageId/preview` `{ version }`: choose the preview version.
- `POST /api/pages/:pageId/publish-requests` `{ version }`: request a public link.
- `POST /api/pages/:pageId/publish-requests/:requestId` `{ approved, reviewed: true, expectedManifestSha256 }`: decide a request (owner or admin).
- `POST /api/pages/:pageId/unpublish`: remove the public link.

## Notes for AI

- Storage: D1 tables from migration `0103_hosted_pages.sql`; files in `FILES` (or `ARTIFACTS`) under `pages/<workspace>/<pageId>/v<n>/<path>`. Code lives in `apps/backend/src/pages/`; shared limits and path rules in `packages/shared/src/hosted-pages.ts`.
- Public publishing uses its own exact-digest request in `hosted_page_publish_requests`, decided by a workspace owner or admin, not the orchestrator approval lane, because the decider is a workspace role. Surfacing these requests in Needs you or the approvals feed is follow-up work.
- `normalizeHostedPagePath` is the only path gate. Keep the served lookup an exact match against the version manifest; never build an object key from the raw request path.
- Never add `allow-same-origin` to the sandbox, and never read a session on `/p/v/` or `/p/s/`.
- `publish_page` stays capped at 1,000,000 characters because employee approvals store the exact payload in a D1 row.
- Not built: a small JSON data store per page, custom domains per page, and per-page analytics.
