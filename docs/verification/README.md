# Verification evidence index

This directory is the dated evidence store for Shiba. Files here are historical receipts. Do not rewrite them when the product changes. Add a new dated receipt instead.

## How to read evidence

1. Start with the date in the file name or heading. Evidence is valid only for the commit, deployment, and environment named inside that receipt.
2. Prefer receipts that name exact commands, commit hashes, deployment URLs, and unverified gaps.
3. Treat screenshots and JSON captures as supporting artifacts. They are not proof without the matching written receipt or command output.
4. Treat missing evidence as missing evidence. Do not infer a pass from a nearby feature, an older run, or a local-only result.
5. Do not claim a live cloud coding run until a receipt satisfies the P2 template in `P2-RECEIPT-TEMPLATE.md`.

## Canonical indexes

| Evidence | Purpose |
| --- | --- |
| `verification.md` | Chronological verification narrative and command evidence. |
| `verification-plan.md` | Historical verification planning record. Read only the section needed for a task. |
| `channel-parity-verification-matrix-20261128.md` | Channel behavior matrix and its dated evidence boundary. |

## Topic receipts

These are starting points, not current truth. Confirm the date and code path before relying on one.

| Topic | Examples |
| --- | --- |
| Product and employee surfaces | `ai-employee-docs-20261107.md`, `catalog-discovery-20261107.md`, `dashboard-layout-20261107.md`, `employee-coordination-20261107.md` |
| Security reviews | `four-priorities-security-v3.md`, `four-priorities-security-v4.md`, `four-priorities-v3-20261105.md` |
| Browser and computer use | `chrome-sidepanel-real-browser-20261130.md`, `computer-offline-local-20261105.json`, matching `.png` and `.jpg` captures |
| Connector and founder flows | `founder-automatic-browser-20261105.json`, `founder-connector-browser-20261105.json`, `founder-evidence-browser-20261105.json` |
| Team and workspace flows | files beginning `team-`, `multiplayer-`, `workspace-`, and `slack-` |
| Deployment and bootstrap | files beginning `bootstrap-`, `control-plane-`, and `run-output-archive-` |

## Artifact naming

Use this pattern for new evidence:

```text
<topic>-<surface>-<yyyymmdd>.md
<topic>-<surface>-<yyyymmdd>.json
<topic>-<surface>-<yyyymmdd>-<detail>.png
```

A receipt must name the exact commit and deployment. Screenshots use the same topic and date as their written receipt whenever possible.

## Adding evidence

- Add new files. Do not edit old receipts except to correct a broken link or an obvious formatting defect that does not change the claim.
- Record what was not verified in the same receipt.
- Never include credentials, private bypass links, cookies, customer data, or unredacted provider responses.
- Keep generated captures out of the repository unless they are needed to understand the receipt.
- Link the receipt from the pull request that depends on it.

## Current launch boundary

The current prototype may be described as deployed only within the limits of the newest dated receipts. No dated live cloud coding run should be claimed until the P2 receipt exists and names the required evidence.
