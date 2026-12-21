---
title: Employee goals
description: Record an outcome and a plan for an AI employee, approve the exact work before it starts, and follow the result in one place.
---

A goal keeps an outcome, a lead employee, the expected files and the plan history together. Use one when the work must last longer than a conversation. A goal is a planning and review record. It is not permission to start work.

## Check that the goal can run

You can plan a goal for any employee. In the app, only **Workspace files** goals can run, and only for these roles:

| Role | Files the goal must include |
| --- | --- |
| Marketing | `marketing/brief.md`, `marketing/campaign.md` and `marketing/claims.json` |
| Research | `research/report.md` and `research/sources.json` |

For any other role, use a [task](/docs/getting-started/) to do the work.

Set the **Role** on the employee before you create the goal. The goal stays with the employee version that it started with. An employee hired from the template catalog can have no role. Use **Edit profile** to set one.

## Create a goal

1. Open the employee's page and select **Goals**.
2. Enter the **Outcome**.
3. In **Deliverable paths**, list the files you expect. Put a comma between them.
4. In **Execution lane**, choose **Workspace files**.
5. Add a source and a **Success criterion** if you have them.
6. Write the **Initial plan summary** and select **Save planning goal**.

This sends no message and starts no run.

You can edit the plan only while the goal is in planning or blocked. **Save new immutable plan version** keeps the older versions in the plan history. **Cancel goal** closes a goal that has not started.

## Read the readiness check

| Readiness | What to do |
| --- | --- |
| **ready** | The planning inputs are complete. You can request approval. |
| **blocked** | Something is missing or not supported. Read the reason and fix it. |
| **unverified** | Shiba could not confirm something, such as the role. The goal cannot run yet. |

The check covers the employee version, the lane, the files, the model and required access. In a team workspace, it also checks that the installation has a signing key.

**Ready** does not promise a good result. It gives no access and approves nothing.

## Request approval

Select **Request approval to execute**. Shiba freezes the outcome, materials, success criteria, plan, employee version and required files in the request. If the plan changes, the old approval does not cover the new plan.

The full request must fit in 3,600 characters. If it is too long, shorten the outcome, the materials or the plan.

### In a personal workspace

The approval card shows in the goal. You can also find it in **Approvals**.

### In a team workspace

Shiba creates a dedicated shared room containing only the requesting person and the exact pinned employee. The approval shows in the goal and in that room. Only the person who made the request can decide it. No work starts before that.

The run uses the handoff's isolated executor, not your personal run store. Membership of the workspace does not start a goal. The room and handoff ids are keyed inside the Worker, so another workspace member cannot precompute and reserve them elsewhere.

## Review the result

- **In a personal workspace,** the goal shows the files and their versions. It is complete when you approve every file.
- **In a team workspace,** the files stay in the room. Select **Open shared room** to see them. Other members can see the goal's status, but not what is in the room.

If you reject the request, the goal goes back to planning and keeps its history. Change the plan and request a new approval. If a run fails, create a new goal.

## Try again safely

If your browser loses the answer after a request, send the same request again. Shiba uses the same approval or handoff lineage rather than starting duplicate work.

If the goal already moved on, select **Refresh goal state** first. In a team room, an old or orphaned approval cannot start untracked work.

## Current limits

- A person must approve each run and check the quality of each result.
- Publishing, sending, buying and deleting need their own approval.
- The app cannot run a **Repository evidence** goal yet. Its form has no field for the repository.
- Team repository execution is not implemented.
- Supplied-event lanes are not goal-executable.
- A goal has one lead employee. You cannot share it between several employees and people.

## Related

- [Approvals](/docs/approval-gates/): see what an approval card shows and allows.
- [Files and revisions](/docs/artifacts/): check the files and ask for changes.
- [Work with your team](/docs/team-workspaces/): use rooms and shared context.
