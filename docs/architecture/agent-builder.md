# Agent builder and trusted mode

The agent builder suggests custom agents from the work a workspace already repeats. It exists so a small company does not have to design its agents by hand: Shiba finds the repeated job, drafts an agent for it, tests the draft on recent real cases, and the owner hires it in draft mode.

Code lives in `apps/backend/src/agent-builder/`. Wire contracts live in `packages/shared/src/agent-builder.ts` and `packages/shared/src/agent-trust.ts`. The dashboard surface is the **Suggested** tab on the Employees page (`apps/frontend/src/components/agent-builder/`).

## Flow

1. **Scan** (`POST /api/agent-builder/scan`): collect work events from the last 28 days. Sources are the caller's own runs (routine, child and review runs excluded), turns in the caller's employee threads (`learning_turns`), and, while `SHIBA_COMPANY_BRAIN=1`, accepted company brain claims (`current` or `history`) that pass the brain's own `BrainAccess` source check. `pattern-cluster.ts` groups events by word overlap and keeps groups with 3 or more events across 2 or more weeks. Hours per week are an estimate and always ship with their basis.
2. **Propose**: for the top 3 open patterns, `proposal-draft.ts` asks the orchestrator model for a job, result and done-when, checked with zod. Tools outside a read-only list are dropped. Without a model or a valid answer, a plain fallback draft is used.
3. **Map**: `proposal-map.ts` turns a proposal into a `CustomAgentConfig` (`approvalPolicy: "standard"`, no `toolScopes`) and an artifact-workspace routine with a schedule trigger and `enabled: false`. The Automations object validates it with `createAutomation`, exactly like a dashboard routine.
4. **Replay** (`POST /proposals/:id/test`): pick the 5 newest cases of the pattern and queue each as a dry-run test run through the Automations object's internal `replay-run` path. Every write is refused by the existing dry-run egress check. Each run still mints its own approval. The owner pastes or reviews the output, `replay.ts` compares it with the team's result, and the owner rates each case.
5. **Hire** (`POST /proposals/:id/approve`, admin only): only a fully rated proposal can be hired. The routine is re-pinned to the reviewed agent version and enabled. Every run still waits for a human approval.
6. **Learn** (`POST /api/agent-builder/edits`): an owner edit is stored in `agent_edit_examples` and fed to the existing learning review as one turn. Skill changes still wait in Needs you for the owner.

## Trusted mode

Trusted mode is behind a per-workspace flag (`agent_trust_settings.trusted_mode`), off by default. An admin can grant trust to one hired agent's routine only when `trust-score.ts` rules pass: 10 approved runs in 30 days, no failed or rejected runs in the last 10, at most 1 large edit in the last 10, and no replay case rated worse.

Enforcement is **shadow only** (`TRUST_ENFORCEMENT = "shadow"`). `checkRunTrust` and `checkActionTrust` record a `would_skip` event and return `decision: "ask"`; the caller still mints the approval. Turning real skips on changes the non-negotiable approval boundary in `AGENTS.md` and needs an explicit developer decision.

Grants stop by themselves on a failed, aborted or rejected run (reconciled in `automations-do.ts`), a new agent config hash, 30 idle days, a volume spike over 2 times the usual day or the daily cap, the owner's "This was wrong" flag, or the workspace flag turning off. Every trust event is written to `agent_trust_events` and the audit log.

## Notes for AI

- A proposal never grants authority. Map it only through `proposalToAgent()`. Never set `auto_approve`, `toolScopes` or `enabled: true` from a proposal.
- `ALWAYS_APPROVE_ACTIONS` in `agent-trust.ts` (money, deletes, new recipients or channels, public posts, sharing, signing, account security, merges, browser and computer actions, delegation) are refused at grant time and again at check time. Do not shorten the list.
- Never put pattern evidence or brain claim text into agent instructions or a routine prompt. Replay tasks quote case text inside `<case>` as data.
- Brain claims reach a pattern only through `brainClaimEvents`, which filters with `BrainAccess`. Never read `brain_claims` for the builder without that filter, and never read `pending` or `rejected` claims.
- The replay `asOf` time is in the task text only. The brain tools do not filter by `asOf` yet.
- Agent output for a replay case is posted by the owner (`/cases/:id/output`). Reading it from the run's deliverables automatically is pending.
- This work is stacked on the company brain PR. Its migrations are `0105_agent_builder.sql` and `0106_agent_trust.sql`, after the brain's `0104_company_brain.sql`.
