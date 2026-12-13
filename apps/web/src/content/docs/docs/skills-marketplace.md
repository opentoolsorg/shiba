---
title: Skills marketplace
description: Browse, review, install, update, upload and export skill bundles without giving them any access.
---

The skills marketplace is where you find ready-made [skills](/docs/skills/) and add your own. A **bundle** is one or more skills, each a `SKILL.md` document, plus a name, summary, author, version, the integrations it expects, and risk notes.

Bundles are instructions only. Installing one never connects an app, grants a tool, or starts work. Every installed skill waits for an owner or admin to activate it, and a run that uses it still needs its own approval.

## Find a bundle

Open **Marketplace** and choose **Skills**. Search by name, skill, author or tag, and filter by source, tag, or what is already installed.

Bundles come from two places:

- **Built in**: the reviewed skills that ship with Shiba, alone and in small packs such as the engineering review pack.
- **Remote catalog**: an optional catalog your operator configures. It is off by default.

## Read it, then install it

Choose **View contents** to read every instruction in the bundle, its expected integrations and its risk notes. Tick **I have read these instructions**, then choose **Install for review**.

In a team workspace, choose **Team workspace** or **Personal** first. Installing into a team workspace needs an owner or admin role; members can read every bundle but cannot install.

The install pins the bundle's checksum. If the bundle changed after you opened it, the install is refused and you are asked to review the current contents.

Each installed skill appears in **Skills** with the status `review`. An owner or admin then chooses **Activate reviewed version** for each skill. Until then no run can use it.

## Update or remove a bundle

When a newer version is available, the card shows **Update available**. Choose **Review update** to see a line-by-line diff from your installed copy, then **Save update for review**. The previously active version stays in use until the new version is activated again.

**Remove** disables every skill the bundle installed.

## Add your own skill

Under **Add your own skill**, either:

- upload a folder as a `.zip`: one folder per skill, each with a `SKILL.md`, and an optional `bundle.json` with `id`, `name`, `summary`, `author`, `version`, `tags`, `requiredIntegrations` and `riskNotes`; or
- paste a single `SKILL.md`.

A `SKILL.md` may start with frontmatter:

```markdown
---
name: Release notes
description: Draft release notes from merged changes for review
---

Read the merged pull requests in the requested range...
```

You see the parsed contents before anything is installed, and the upload goes through the same review and activation path.

Uploads are limited to 512 KB compressed, 40 files, 64 KB per file, 1 MB in total, and 10 skills. Every file must be text. Only `SKILL.md` instructions are kept; other text files, such as scripts or notes, are listed and dropped, and nothing in an upload is ever run.

## Share a bundle

Choose **Export zip** on a bundle to download it in the same layout uploads accept. For an installed bundle the export contains your current versions. Publishing to a shared catalog is not supported; share the file yourself.

## For operators: a remote catalog

Set both variables on the Worker:

```sh
SHIBA_SKILLS_MARKETPLACE=1
SHIBA_SKILLS_CATALOG_URL=https://skills.example.com/catalog.json
```

The URL must be public `https`. The Worker refuses private and loopback hosts and redirects, reads at most 512 KB and 100 bundles, and treats the response as untrusted data. The index looks like this:

```json
{
  "format": "shiba.skill-catalog.v1",
  "bundles": [
    {
      "id": "support-replies",
      "name": "Support replies",
      "summary": "Draft support replies for review.",
      "author": "Example Co",
      "version": "1.0.0",
      "tags": ["support"],
      "requiredIntegrations": ["Helpdesk"],
      "riskNotes": ["Drafts only; never sends."],
      "skills": [{ "slug": "reply-drafts", "skillMd": "---\nname: Reply drafts\n---\n\nDraft a reply..." }],
      "sha256": "<checksum>"
    }
  ]
}
```

`sha256` is the lowercase hex SHA-256 of the UTF-8 text `JSON.stringify({ id, version, skills: skills.map(({ slug, skillMd }) => ({ slug, skillMd })) })`. A bundle whose checksum does not match, or that fails validation, is refused and listed as refused in the dashboard. Built-in bundles and uploads work whether or not the remote catalog is on.
