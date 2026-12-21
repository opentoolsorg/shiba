---
title: Skills marketplace
description: Find ready-made skills, read them before you install, keep them up to date, and add or share your own as SKILL.md files.
---

The skills marketplace is where you find ready-made [skills](/docs/skills/) and add your own. Skills come in bundles of one or more. Each bundle names its author, the apps it expects and the risks.

A bundle holds instructions only. When you install one, Shiba does not connect an app, give a tool or start work. Each skill must be activated before a run can use it, and each run needs its own approval.

## Find a bundle

Open **Marketplace** and choose **Skills**. Search by name, skill, author or tag. You can filter by source, by tag, or by **Installed only**.

| Source | What it is |
| --- | --- |
| **Built in** | Skills that ship with Shiba, alone and in small packs. |
| **Remote catalog** | An optional catalog that the person who runs Shiba sets up. It is off by default. |

## Read it, then install it

1. In a team workspace, choose **Team workspace** or **Personal** first. Only an owner or admin can install for the team. Members can read every bundle.
2. Choose **View contents**. Read every instruction, the expected apps and the risk notes.
3. Tick **I have read these instructions**, and choose **Install for review**.
4. Open **Skills → Run-attached skills**. Each new skill has the status `review`.
5. Choose **Activate reviewed version** for each skill that you want to use.

In a team workspace, the person who installs a bundle must also activate its skills. Another admin cannot activate them.

If the bundle changed after you opened it, Shiba refuses the install. Read the new contents and try again.

## Update or remove a bundle

When a newer version exists, the bundle shows **Update available**.

1. Choose **Review update** to see each changed line.
2. Choose **Save update for review**.
3. Activate the new version in **Skills**. The old version stays in use until then. If the update drops a skill, Shiba disables that skill at once.

**Remove** disables every skill that the bundle installed.

## Add your own skill

Under **Add your own skill**, do one of these:

- Upload a `.zip` file. Put each skill in its own folder with a `SKILL.md` file.
- Paste one `SKILL.md`, then choose **Preview pasted skill**.

A `SKILL.md` can start with a name and a description:

```markdown
---
name: Release notes
description: Draft release notes from merged changes for review
---

Read the merged pull requests in the requested range...
```

Every skill needs a name. If the file has no `name`, Shiba uses its first `#` heading.

A `.zip` file can also hold a `bundle.json` file with any of these fields: `id`, `name`, `summary`, `author`, `version`, `tags`, `requiredIntegrations` and `riskNotes`. Write the version as three numbers, such as `1.0.0`.

You see the contents before you install them. Then the bundle follows the same review steps as any other.

| Limit | Value |
| --- | --- |
| Size of the `.zip` file | 512 KB |
| Files in it | 40 |
| Size of one file | 64 KB |
| Size of all files together, unzipped | 1 MB |
| Skills in one bundle | 10 |
| Length of one `SKILL.md` | 20,000 characters |
| Instructions in one skill | 16,000 characters |

Every file must be text. Shiba keeps only the `SKILL.md` instructions. It lists other files, such as scripts, and drops them. It never runs anything from an upload.

> **Note.** A run has a much smaller limit than an upload. The task and its attached skills can have at most 4,000 characters together. Keep a skill short if you want to attach it to a run.

## Share a bundle

Open a bundle and choose **Export zip**. You can upload that file again in another workspace. For an installed bundle, the file holds your current versions. Shiba cannot publish to a shared catalog, so send the file yourself.

## For hosts: add a remote catalog

Set both variables on the Worker:

```sh
SHIBA_SKILLS_MARKETPLACE=1
SHIBA_SKILLS_CATALOG_URL=https://skills.example.com/catalog.json
```

The address must be a public `https` address on the standard port. Shiba refuses private addresses and redirects. It reads at most 512 KB, and refuses a catalog with more than 100 bundles. The file looks like this:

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

`sha256` is a checksum in lowercase hex. Calculate the SHA-256 of this text in UTF-8:

```js
JSON.stringify({ id, version, skills: skills.map(({ slug, skillMd }) => ({ slug, skillMd })) })
```

Shiba refuses a bundle with an error or a wrong checksum, and names it in the dashboard. Built-in bundles and uploads work without a remote catalog.

## Related

- [Skills](/docs/skills/)
- [Permissions and roles](/docs/permissions/)
- [Configuration](/docs/configuration/)
