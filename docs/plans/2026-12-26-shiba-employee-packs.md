# Shiba employee packs: sales-led implementation plan

**Owner:** founder and implementation engineer. **Status:** proposed rollout, December 26, 2026. This is a dated plan, not a claim that all features are live.

## Positioning and first buyer
Sell the outcome and implementation, not another workflow editor: repeatable AI employees with customer-controlled access, inspectable results and a human decision boundary. Start with US Shopify service agencies of 5–30 people that manage several stores. A single deployment can expand across clients. Shopify Sidekick already covers many single-store tasks; compete on a client's checklist, external evidence, recurring work and multi-client separation.

Prioritize an export-based launch reviewer before payment, fulfillment, public messaging or store mutation. Independently verify willingness to pay; do not infer demand from stars or website traffic.

## Offer ladder (experiments, not posted prices)
- Free 15-minute demo using fictional or expressly cleared export data.
- One review-workflow starter pilot: fixed setup and optional monthly care, limited to one client, one checklist and a defined export size. Agree scope, hosting and AI-provider charges before quoting; no automatic subscription or payment.
- Custom implementations: existing website quotes from $1,500 setup plus $300/mo care, infrastructure and models separate.
- Hosted software: existing published plans are planned, not currently on sale. Do not advertise checkout or autonomous actions as available until verified.

Measure the customer's current review time, review turnaround, confirmed defects, false positives, hours saved, acceptance and actual ongoing support time. Example: six hours of reusable capacity at $40/hour is $240 of staff time, not guaranteed cash savings.

## Pack contract and reusable architecture
Use the existing versioned employee-bundle schema rather than inventing another DSL. A recipe contains one role, instructions and skills, expected output names, app requirements and disabled suggested routines. Its digest and preview are reviewed before import. Import does not grant tool access or configure a schedule. The current portable bundle is personal-only; team installation must be separately authorized or implemented with a server-verified membership/role guard, isolated client workspace and a versioned receipt. No cross-client connections or shared secrets.

| Area | Existing implementation | Next step |
| --- | --- | --- |
| Offer and discovery | Astro industries, use cases, demo form, marketplace | A specific solution page, local demo, downloadable recipe, source-tagged demo requests |
| Pack authoring | employee-builder; EmployeeBundleSchema; employee-bundles preview/import/export | Versioned catalog of validated personal recipes; only add in-app install after preview/role tests |
| Inputs | files, exports, approved connected apps | Schema validation, user-provided checklist, bounded records, version/digest and source provenance |
| Execution | jobs, skills, goal/run spine and approvals | Deterministic field checks; AI for explanations and grounded drafts; no external mutation |
| Verification | run deliverables and QA checks | Structured findings, source-row evidence, known-good/known-bad fixtures and a human review |
| Delivery | preview/import, workspace files, Needs you | Separate approval to send/publish; human-readable launch report, history and feedback |
| Scheduling | personal automations, team text routines | Live app-triggered workflow only after supported runtime, durable event receipt, dedupe and stop tests |
| Billing | workspace plans, credits, demo requests | Invoice the agreed pilot manually; usage and care limits; real checkout after commercial/operational readiness |

## Phase 1: first working preview (this PR)
- Add focused /solutions/shopify/ beneath the existing brand. Link from the ecommerce vertical; retain general homepage.
- Run the deterministic checker in the visitor's browser, with a sample and bounded CSV input. No fetches, persistence, image access or store writes in the checker. Show blockers, items to review and source rows.
- Keep checklist deliberately narrow: URL handle, Title, SKU, Price and Product image URL (also accept equivalent legacy names; reject duplicate equivalents). Handle groups may contain variants and image-only continuations. A missing SKU, duplicate SKU, zero price or missing image may be intentional. Malformed data fails explicitly; clean results are not a certification.
- Supply the portable personal employee recipe, with no active grants or schedules. Connect to existing demo request with a predefined job description. Do not misrepresent a local deterministic demo as a live AI or connector run.
- Acceptance: fixtures include quoted multiline CSV, current and legacy aliases, duplicate SKU, missing prices and images, image-only metadata, invalid or colliding headers, malformed inputs and bounds. Recipe passes the canonical schema. Build and browser-test light/dark mobile/desktop, verify sitemap and CTA and the typed data contract.

## Phase 2: internal pilot and live acceptance
1. Set up one isolated personal/self-hosted workspace, approved run runtime and company-specific rules.
2. Import the recipe through preview; inspect archived/pending-review state, then activate using ordinary controls. Test rejection; prove it runs nothing.
3. Upload supplied CSV and checklist; run the task with no connector or store mutation. Require expected report and findings CSV. Compare deterministic findings against the fixture; ensure no hallucinated data or spreadsheet formulas. Check larger and malformed input and access/visibility.
4. Confirm owner approval, real model, real runtime, output viewer and source-row evidence end-to-end. Document exact version, dated evidence and limitations. Do not claim live operational readiness on unit tests alone.
5. Ask three agency operators to assess a demo; with permission use sanitized exports and obtain written scope for a paid pilot. Record baseline, acceptance, exceptions and support cost. Never request store credentials over email.

## Phase 3: productize the successful pilot
- Add signed, versioned catalog references to the installed recipe; support explicit update previews and compare current customized skills rather than overwriting them. Display status: preview, configured, verified, active, paused, blocked.
- Team import requires separate tenant/member and employee grant checks; confirm revoke/pause, duplicate request handling and no cross-client data. No migration without staging evidence and owner approval.
- For connectors, start with read-only Shopify exports/API and external data from approved sources. Add configurable per-client checklist and asset manifest; deterministic validator should be reusable in the run path. Source versions, rows and findings must survive retries.
- Gate writes behind exact reviewed inputs and current grant, with idempotency, unknown-outcome reconciliation, audit, and a visible stop. Never rely exclusively on action-name heuristics for financial or destructive operations. Check deployed integrations before enabling.
- Enable recurring work only after appropriate runtime support, scheduler/deduplication, bounded costs, owner-configured cadence and test evidence. Current team routine only generates text; do not promise unattended app/file tasks in current hosted team workspaces.
- Build onboarding and dashboard only around evidenced needs: choose pack, inspect permissions, test sample, provide checklist, validate connections, activate, inspect history, pause/revoke.
- Expand to client reporting (ad/data jobs), local lead follow-up (enquiry and call-follow-up), gym membership tracking (existing lead/report skills), and bill review only after buyer validation. Reuse same pack architecture; don't build separate CRM or billing products.

## 30-day go-to-market
Week 1: implement and verify single workflow, sample, and solution page. Week 2: qualify Shopify agencies through the public Partner Directory and prepare personalized demos without sending customer data. Week 3: run a small set of paid pilots and compare time/quality to baseline. Week 4: convert validated pilots into recurring care, standardize instructions and gather permission for a factual case study. No outbound message or customer-data processing without authorization; honor opt-outs and US commercial-email rules.

## Go/no-go criteria
Proceed only when real client data has an approved test workflow, pricing covers support/compute, and the buyer confirms value. Pause if the checker yields misleading claims, tenant boundaries fail, unknown external outcomes can duplicate writes, live integration is not verified, or recurring costs exceed limits. Do not launch paid platform plans merely because the local marketing demo works.
