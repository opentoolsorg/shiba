# Role-based Bots and required deliverables

Bots can prepare code, marketing drafts, research reports and operations
runbooks in an approved repository. Role starters configure editable Bot
instructions and required files. They do not connect an account, start a task,
or publish anything when selected.

The Marketing repository workflow has passed browser and sandboxed Linux
Electron acceptance with a deterministic model CLI fixture
(`liveInference: false`). This verifies role setup, approval, file capture,
download and failure handling, not live model inference or campaign quality;
the [acceptance audit](../audits/employee-deliverables.md) records the details.

## Create and run a Bot

1. Open **Bots** and choose **Engineering**, **Marketing**, **Research** or
   **Operations** under **Start from a role**. Review the draft name,
   instructions and required deliverables. If the draft already has role
   content, choose whether to keep or replace it; use **Edit bot** for a saved
   Bot.
2. Review **Harness**, **Model**, **Model connection**, **Sandbox** and
   **Default repository**. Use a supported harness and an actual repository
   where the work belongs. For local execution, pair a computer and
   authenticate its supported CLI. Click **Create bot** to save the reviewed
   configuration.
3. Click **Launch bot** and describe the outcome, supplied facts and success
   criteria. The composer shows the selected Bot's required files. Select
   **Local (Paired computer)** and its computer, or **Cloud (Sandbox)**.
4. Send the task, inspect its frozen approval payload and approve it. Grant
   any additional tool permission only after reviewing that request.
5. Open the completed run's **Deliverables** section. Download the captured
   files, inspect their content and check the evidence supporting their claims.
   The same version remains available when you reopen the conversation.

| Starter | Required files |
| --- | --- |
| Engineering | No fixed output path; code locations depend on the task. |
| Marketing | `marketing/brief.md`, `marketing/campaign.md`, `marketing/claims.json` |
| Research | `research/report.md`, `research/sources.json` |
| Operations | `operations/runbook.md` |

The starters preserve the harness, model, connection, sandbox and repository
already selected in the new-Bot form. Instructions and required files remain
editable before saving. Use **Required deliverables** to enter one path per
line; clearing the field removes the requirement from the saved configuration.
Each queued task keeps the required paths frozen into its approval.

## What the file checks establish

Requested files must be complete, nonempty UTF-8 text files. JSON outputs must
also parse. Each file can contain at most 16 KiB and the requested set at most
64 KiB. Up to eight unique relative `.md`, `.txt`, `.json` or `.csv` paths are
supported. Hidden paths, parent traversal and duplicate names that differ only
by case are refused.

`marketing/claims.json` is checked further, as a typed claims ledger: a JSON
array whose entries each carry a non-empty `id` matching the canonical grammar
`[a-z][a-z0-9-]{0,31}`, a non-empty `claim`, and a non-empty `support` array of
the supplied facts backing the claim (repository file paths or provided source
URLs). Ids must be unique. A claim with empty or missing support fails
verification — unsupported claims belong in the brief's Unsupported claims
section. Citations in `marketing/brief.md` and `marketing/campaign.md` use
bracketed ids (`[c1]`) exactly as recorded in the ledger; every ledger id must
be cited in at least one of the two documents and every bracketed citation must
resolve to a ledger id. `marketing/brief.md` must carry the section headings
Audience and objective, Positioning, Supported claims, Unsupported claims and
Evidence and checks; `marketing/campaign.md` must carry Copy, Alternatives,
Calls to action and Review checklist. These checks are structural: they prove
the ledger is well-formed, supported and traceable, never that the cited facts
actually say what the claim asserts.

`research/sources.json` is checked further, as a typed source ledger: a JSON
array whose entries each carry a non-empty `id` and `title`, a `url` or `path`,
`evidence` describing what was actually used from the source, and optional
`accessedAt` / `accessLimitations` strings. Ids must be unique and match the
canonical grammar `[a-z][a-z0-9-]{0,31}` (lowercase letter start, lowercase
alphanumerics and hyphens), which keeps citations unambiguous. An empty array
is valid only as the documented no-source case. Every ledger id must be cited
in `research/report.md` using the bracketed citation syntax `[s1]`, and every
bracketed citation in the report must resolve to a ledger id — unknown
citations fail the run. A bare id inside a longer word or a longer id (for
example `s1` inside `s10`) does not count, and neither does ordinary Markdown
link syntax (`[s1](https://…)` is a link, not a citation). The canonical
contract lives in `packages/shared/src/research-ledger.ts` and is injected into
every run expecting `research/sources.json`, so older saved bot templates
follow the same rules. These are structural checks only: they prove the ledger
is well-formed and that citations trace to it, never that a source says what
the report claims, that the report's conclusions are correct, or that the
evidence was interpreted faithfully.

Missing or invalid required files fail the run. A partial set does not become
a completed deliverable bundle. Downloaded content is checked against its
recorded byte count and SHA-256 digest. Capture checks do not establish factual
accuracy, campaign effectiveness, correct research conclusions or a safe
operational procedure. Review those against the goal and underlying evidence.

Downloads require the same authenticated owner and conversation as the run.

Personal local execution (the approved authority-snapshot lane) does not
support required deliverables: the snapshot freezes the exact task, so no
deliverable instructions may be injected after approval, and capture
validation is therefore not offered on that lane. Runs combining personal
execution with required outputs are refused at validation.
The retained files remain available from that run after refresh. Only requested
outputs are retained as downloadable deliverables; ordinary run/list responses
carry file metadata rather than document bodies.

## Current scope

These are repository-based draft workflows and a bounded role-artifact increment
toward the product goal of AI employees in a shared
workspace with bot collaboration. Use a real approved content or project
repository; general business workspaces, shared goal/task ownership and scoped
bot handoffs remain part of the [larger employee goal](ai-employees.md). Role
instructions do not grant a Bot new browser, mailbox, social, CRM or analytics
permissions.

The Marketing journey was exercised in both browser and sandboxed Linux
Electron, with 14 UI steps and 18 protocol checks on each target. The tests
used a deterministic CLI fixture and recorded `liveInference: false`. They
confirmed that missing required files fail the run and expose no partial
download bundle. This is bounded repository-draft acceptance, not evidence of
live model inference, semantic accuracy, campaign effectiveness or the full
Marketing employee workflow. Research and Operations have repository templates
and required outputs, but their role-specific journeys have not passed the same
acceptance. The [acceptance audit](../audits/employee-deliverables.md) records
the detailed checks, limitations and retained evidence.

Writing a campaign, reply draft or runbook does not post content, send mail,
create a schedule or deploy software. Those actions need their own supported
connection, destination, authorization and result verification. The required
files mechanism provides inspectable outputs for review; full employee
behavior remains separate acceptance work.
