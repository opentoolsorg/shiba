# P2 live cloud coding run receipt template

Copy this file into a dated receipt before claiming that Shiba completed one real cloud coding run. Delete no section. Write `not verified` where evidence is missing.

## Identity

| Field | Required value |
| --- | --- |
| Date and time | `TODO` |
| Commit SHA | `TODO` |
| Pull request or branch | `TODO` |
| Deployment URL | `TODO` |
| Cloudflare account or environment | `TODO` |
| Operator | `TODO` |
| Model and harness route | `TODO` |
| Repository used for the coding task | `TODO` |

## Input and approval

Record the exact task, repository, branch, model route, test command, and required deliverables. Include the approval identifier and the frozen input hash prefix. State who approved it and when.

Required proof:

- Approval existed before sandbox creation.
- The approved input hash matched the dispatched input hash.
- No credential value appeared in the approval, transcript, logs, diff, or screenshot.

## Execution timeline

| Step | Evidence |
| --- | --- |
| Task queued | `TODO` |
| Human approved exact input | `TODO` |
| Sandbox created after approval | `TODO` |
| Repository cloned inside the sandbox | `TODO` |
| Model or harness executed | `TODO` |
| Tests or checks ran | `TODO` |
| Result collected | `TODO` |
| Sandbox reached terminal state | `TODO` |

## Result evidence

Attach or link:

- Run identifier.
- Diff or artifact bundle reference.
- Changed file list.
- Test command and exit code.
- Final status and error class, if any.
- Relevant screenshots or structured JSON.

## Negative control

Prove the approval gate with a rejected or expired approval in the same environment.

Required result:

- No container starts.
- No repository clone starts.
- No provider credential is provisioned.
- The final state says the work was rejected or expired.

## Resource measurement

| Measurement | Value |
| --- | --- |
| Wall clock time | `TODO` |
| Peak memory | `TODO` |
| Container size class | `TODO` |
| Model token or cost data, if available | `TODO` |

## Claim allowed by this receipt

State the narrowest truthful claim. Example:

```text
On <date>, commit <sha> completed one cloud coding run for <repository> after human approval. The run produced <result>. It does not prove reliability, cost, concurrent use, or every harness.
```

## Not verified

List every remaining gap. Include reliability, cost, semantic quality, publication, concurrent use, unsupported providers, and anything the evidence does not show.
