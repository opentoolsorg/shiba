---
title: "AI content approval: a draft is not permission to publish"
description: Separate AI-assisted drafting, human review, and publication so a saved draft cannot trigger an unapproved external change.
pubDate: 2026-11-30
category: guide
summary: Treat content creation, review, and publication as separate decisions tied to the final text and destination.
---

![Chat bubbles converging into a single approval card](/blog/approvals-in-slack-not-another-dashboard.png)

An AI-generated draft can be useful before it is ready to publish. Saving or completing the draft should not send an email, post to a public account, or update a live page.

Keep drafting, execution, and publication as separate capabilities. Each step has a different effect and needs its own review boundary.

## A draft is a proposal

A draft is content for a person to inspect. It may contain unsupported claims, missing context, or wording that does not fit the audience. A successful generation step only means text was produced. It does not mean the text is accurate or approved.

Keep the draft editable. Record which product facts it uses and flag missing information rather than filling gaps with guesses.

## Review the final version

Review the exact text that will leave the workspace. Edits made after review can change the meaning, add a claim, or remove a required caveat. If the final content changes, review that version again.

Check the audience, channel, links, and any claims about current product behavior. The [Readiness page](/docs/readiness/) lists dated verification; source code and unit tests do not prove that a live provider or publication path works.

## Bind publication approval to the action

A publication decision should name the final content, destination, account, and operation. “Publish the campaign” is not enough if it leaves unclear which version goes where.

The approval should be separate from permission to create the draft. If the destination or content changes, ask for a new decision.

## Verify what happened

After an authorized publication, read back the destination and record the result. A timeout or a success message alone does not establish whether a post or email was created. The workflow should be able to detect and handle retries without sending duplicates.

## Does an approved draft publish automatically?

No. A draft approval and a publication approval authorize different actions. Shiba's current Marketing employee workflow is documented as partial; this article describes the safety boundary, not a claim that Shiba can publish to external destinations.

See [permissions and roles](/docs/permissions/) for action authority, and [files and revisions](/docs/artifacts/) for reviewable deliverables. The [approval guide](/blog/approval-gate/) covers the separate decision before a coding run starts.
