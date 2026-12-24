# Waitlist signups

The website has a signup form at `/waitlist/` for project updates and contributors. This page is for the person who operates the Worker behind that form. It explains what is stored, and how to list or delete entries.

The form does **not** control access to Shiba. Anyone can read the code and host it without signing up.

The page says so, and links to the way into the hosted app: the access request form at `https://app.tryshiba.dev/app/?access=request`. The link is next to "Try it myself" and on the panel after the form. Those requests are a different list. The owner of the deployment answers them in the app.

## What is stored

The `Waitlist` Durable Object keeps one row for each email address, in SQLite.

| Field | Value |
| --- | --- |
| `email` | The address in lowercase. |
| `interest` | `early-access`, `contribute`, `both`, `pro-plan` or `team-plan`. The form offers `early-access`, `team-plan` and `contribute`. |
| `github` | A GitHub username, or empty. |
| `created_at` | The time of the signup, in milliseconds. |

An entry is stored only if the API answers with success. Shiba sends no email to the people on the list.

## Send a signup

`POST /api/waitlist` is public. The website is static, and its `_redirects` file passes this address to the Worker at `app.tryshiba.dev`.

The API accepts a request only if:

- it comes from the Worker's own origin or from `https://tryshiba.dev`
- it is JSON and no larger than 4 KiB
- the email, the interest and the consent are valid
- the hidden `company` field is empty

The API allows five signups for each IP address in a clock hour. It stores a SHA-256 hash of the address without a secret, so an IPv4 address can be guessed back from it. This is basic protection. For a busy site, add Cloudflare WAF or Turnstile.

A new address and a repeated address get the same answer, `{ "ok": true }`. A repeated signup changes nothing. So the public API never shows who is on the list.

If you use another domain for the website, change `PAGES_ORIGIN` in `apps/backend/src/waitlist.ts`.

## List or delete entries

Only the operator of the installation can use these routes. Members of a team workspace cannot.

| Request | Result |
| --- | --- |
| `GET /api/admin/waitlist` | The newest 1,000 entries. There are no more pages. |
| `DELETE /api/admin/waitlist` | Deletes one entry. Send the address as JSON. |

```json
{ "email": "person@example.com" }
```

**Warning:** You cannot undo a delete. The answer is `{ "ok": true }` even if the address was not on the list.

**Warning:** The list holds personal data. Do not publish it, paste it into an issue, or give it to an employee. There is no CSV export.

## Test the form

`pnpm docs:dev` serves the website only. It has no `/api/waitlist`, so test the form with a running Worker.

After a deployment, check the public route while you are signed out. Use your own hostname:

```sh
curl -si -X POST https://shiba.example.com/api/waitlist \
  -H 'Origin: https://shiba.example.com' \
  -H 'Content-Type: application/json' \
  -d '{}'
```

The correct answer is `400`, and nothing is stored. A `302` or `401` means that Cloudflare Access blocks the form.

Then open `/api/admin/waitlist` while you are signed out. It must not show the list.

When the deployment manages Cloudflare Access, Access protects the full hostname. A second policy lets a fixed list of paths through, and `/api/waitlist` is one of them. Test each hostname that you use. A policy for one hostname does not protect another.

## Related

- [Security](https://tryshiba.dev/docs/security/): see how sign-in and public routes work.
- [Deployment](https://tryshiba.dev/docs/deployment/): set up Cloudflare Access for your hostname.
- [Contributing](https://tryshiba.dev/docs/contributing/): help to build Shiba.
