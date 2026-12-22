---
title: Employee goals
description: Write down a result you want and a plan for it, approve the work before it starts, and follow the files in one place.
---

A goal is a result that you want from one AI employee, with a plan to get there. For example: "A launch brief and a campaign plan for our spring workshop." The goal keeps the plan, the approval and the finished files together.

Use a goal when you want to keep the plan with the work. For a quick job, use a [task](/docs/getting-started/). A saved goal is not permission to start work. A person approves each run.

## Check that the goal can run

You can plan a goal for any employee. In the app, only goals that make files can run, and only for these two roles:

| Role | Files that the goal must list |
| --- | --- |
| Marketing | `marketing/brief.md`, `marketing/campaign.md` and `marketing/claims.json` |
| Research | `research/report.md` and `research/sources.json` |

`claims.json` lists the claims in the brief and the campaign, with support for each one. `sources.json` lists the sources of the report. Shiba checks the form of both files. It does not check that a claim is true.

For any other role, use a [task](/docs/getting-started/).

Set the **Role** on the employee before you create the goal. A goal keeps the employee's profile from the day you created it. Later changes to the profile do not reach that goal. An employee from the template catalog can have no role. Use **Edit profile** to set one.

## Create a goal

1. Open the employee's page and select **Tasks**, then **Goals**.
2. Enter the **Outcome**: the result that you want.
3. In **Deliverable paths**, list the files from the table above. Put a comma between them.
4. In **Execution lane**, choose **Workspace files**.
5. Add a source and a **Success criterion** if you have them. A success criterion says how you will know that the result is good.
6. Write the **Initial plan summary** and select **Save planning goal**.

**For a Marketing goal, check the file list.** The form can start with only the brief and the campaign. Add `marketing/claims.json` yourself:

```text
marketing/brief.md, marketing/campaign.md, marketing/claims.json
```

You cannot change the file list after you save. If a file is missing, the goal shows **blocked**. Create a new goal with the full list.

Saving sends no message and starts no run.

## Change or cancel the plan

You can edit the plan while the goal is in planning or blocked. Select **Save new immutable plan version**. The older versions stay in the plan history.

**Cancel goal** closes a goal that has not started.

## Read the readiness check

| Readiness | What to do |
| --- | --- |
| **ready** | The plan is complete. You can request approval. |
| **blocked** | Something is missing or not supported. Read the reason and fix it. |
| **unverified** | Shiba could not confirm something, such as the role. The goal cannot run yet. |

The check covers the employee, the type of work, the files, the model and the access that the plan needs. In a team workspace, it also checks a signing key. The person who runs Shiba sets that key.

**Ready** does not promise a good result. It gives no access and approves nothing.

## Request approval

Select **Request approval to execute**. The request holds the outcome, sources, success criteria, plan and file list as they are now. If you reject it and change the plan, you need a new approval.

The full request must fit in 3,600 characters. If it is too long, shorten the plan, or create a goal with a shorter outcome or source.

### In a personal workspace

The approval card shows in the goal. You can also find it in **Approvals**.

### In a team workspace

Shiba makes a separate room for this goal. Only you and the employee are in it. The approval shows in the goal and in that room. Only the person who made the request can decide it. No work starts before that.

## Review the result

- **In a personal workspace,** the goal shows the files and their versions. The goal is complete when you approve every file.
- **In a team workspace,** the files stay in the room. Select **Open shared room** to see them. Other members can see the goal's status, but not what is in the room.

If you reject the request, the goal goes back to planning and keeps its history. Change the plan and request a new approval. If a run fails, create a new goal.

## If the page loses the answer

Your browser can lose the connection after you request approval. Select **Refresh goal state**, or load the page again. If no request shows, send it again. Shiba uses the first request and does not start the work twice.

## Current limits

- A person must approve each run and check each result.
- Publishing, sending, buying and deleting need their own approval.
- The app cannot run a **Repository evidence** goal yet. Its form has no field for the repository.
- A **Supplied events** goal cannot run yet, so goals for the Operations role cannot run.
- A goal has one lead employee. Several employees cannot share it.

## For developers

These notes say how the server handles team goals and repeated requests.

- The server creates a dedicated shared room containing only the requesting person and the exact pinned employee. "Pinned" means one saved version of the profile.
- The server makes the room and request IDs with a secret key. Another member cannot precompute and reserve them elsewhere.
- A team goal runs in the room's isolated executor. It does not show in your personal list of runs.
- For a repeated request, the server uses the same approval or handoff lineage rather than starting duplicate work.
- In a team room, an old or orphaned approval cannot start untracked work.
- Team repository execution is not implemented.
- Supplied-event lanes are not goal-executable.

## Related

- [Approvals](/docs/approval-gates/): see what an approval card shows and allows.
- [Files and revisions](/docs/artifacts/): check the files and ask for changes.
- [Work with your team](/docs/team-workspaces/): use rooms and shared context.
