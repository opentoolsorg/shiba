---
title: Review and sign off work
description: Assign a task owner, ask the right person to review it, and record an approve or send back decision.
---

Shared tasks in a team workspace have an owner and, optionally, a reviewer. A decision by the reviewer is a record, not an execution: approving a task marks it done, and sending it back returns it to work. Neither action starts a run, creates an approval, or notifies anyone outside the task.

Open **Work** with a team workspace selected. The left panel groups tasks into **Needs you**, **Assigned to me**, and **Everything**; select a task to open its details on the right.

## Assign an owner

The **Owner** row lists active workspace members first, then the workspace's employees. People appear by email, employees by name and avatar. Selecting an owner records who is responsible. It starts no run, creates no approval, and sends no notification, and an employee owner does not pick the task up by itself.

When you create a task from the quick-add form, the same choice is labelled **Assignee** and defaults to **Unassigned**.

A human owner must be an active member of the workspace. If the saved owner is no longer a member, the row reads **Unavailable owner** and any active member can set a new one.

## Ask for a review

Choose the person or employee in the **Reviewer** row, then move the task to **In review** in the **Status** row yourself. Nothing moves a task into review automatically.

The reviewer opens the task and sees **Waiting for your review** with two decisions:

- **Approve** marks the task done.
- **Send back** returns the task to in progress and requires a reason of up to 2000 characters. The reason stays on the task for whoever picks the work up again.

Only the reviewer can use this panel. A workspace owner or admin who is not the named reviewer closes a reviewed task through **Status → Done** instead.

| Who | Can close a task that is in review |
| --- | --- |
| The named reviewer | Yes, with **Approve**, or by marking it done. |
| A workspace owner or admin | Yes, through **Status → Done**. |
| Anyone else | No. The Done option is hidden and a disabled checkbox explains why. |
| A task with no reviewer | Any member can mark it done. |

An employee can be chosen as a reviewer, but employees do not review work. A task reviewed by an employee can only be closed by a workspace owner or admin.

## What Needs you shows

**Needs you** collects the tasks and approvals that wait on you:

- A task in review where you are the reviewer, labelled **In review**.
- A task flagged **Blocked** where you are the owner or the reviewer, labelled **Blocked**.
- A room handoff approval waiting for your decision, which carries no label.

Done, completed, and cancelled tasks never appear in the list. When nothing waits on you, the section reads **Nothing needs you**.

## Follow a task to the employee

The task details include links that take you out of the task and back again.

**Open employee page** appears when the owner is an employee you can chat with. It opens that employee's page with a **Task brief** card on top:

- The card shows the task title, objective, and the **Done when**, **Context**, and **Waiting on** details, up to 4000 characters.
- **Start conversation** creates a private room with the employee and copies the brief to your clipboard, so you can paste it. It does not send the brief for you.
- **Copy brief** copies the same text, and **Dismiss** closes the card.

Opening the page starts no run and sends no message. The brief lives only in the open page: dismissing the card, leaving the employee page, or switching workspace drops it.

To return to the task, open the employee's **Work** section and select the task from **Task queue**.

**Open linked conversation** appears on tasks that came from a room handoff. It opens the room with the handoff selected.

## Related

- [Work with your team](/docs/team-workspaces/) for membership and workspace roles.
- [Approvals and control](/docs/approval-gates/) for run and publication approvals, which are separate from a review decision.
- [Permissions and roles](/docs/permissions/) for what each role can do.
