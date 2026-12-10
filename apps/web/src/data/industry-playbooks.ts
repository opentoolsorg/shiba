export type IndustryPlaybookCard = {
  title: string;
  description: string;
  art: 'briefing' | 'project' | 'invoice' | 'records' | 'finance' | 'growth';
  caption: string;
  logos: Array<{ src: string; label: string; x: number; y: number; delay?: number }>;
};

export type IndustryPlaybook = {
  eyebrow: string;
  title: string;
  lead: string;
  painPoints: Array<{ title: string; description: string }>;
  cards: IndustryPlaybookCard[];
};

const logo = (src: string, label: string, x: number, y: number, delay = 0) => ({ src, label, x, y, delay });
const trio = (
  first: [string, string],
  second: [string, string],
  third: [string, string],
): IndustryPlaybookCard['logos'] => [
  logo(first[0], first[1], 11, 18),
  logo(second[0], second[1], 78, 18, 140),
  logo(third[0], third[1], 78, 72, 280),
];
const card = (
  title: string,
  description: string,
  art: IndustryPlaybookCard['art'],
  caption: string,
  logos: IndustryPlaybookCard['logos'],
): IndustryPlaybookCard => ({ title, description, art, caption, logos });

export const INDUSTRY_PLAYBOOKS: Record<string, IndustryPlaybook> = {
  'b2b-saas': {
    eyebrow: 'Product operating system',
    title: 'The product team rhythm SaaS companies keep rebuilding.',
    lead: 'Use Shiba employees to prepare launch evidence, customer research, repository changes, and renewal-risk handoffs as inspectable artifacts. Publication, customer contact, deployment, and revenue action stay human.',
    painPoints: [
      { title: 'Product evidence is scattered', description: 'Customer calls, support escalation, roadmap notes, and repository state live in different tools, so prioritization becomes a weekly reconstruction exercise.' },
      { title: 'Launch work restarts every release', description: 'Positioning, proof, channel drafts, owners, and verification steps are reassembled manually even when the release motion is repeatable.' },
      { title: 'Renewal risk appears too late', description: 'Usage concerns, invoice context, and customer objections surface only when the renewal is already at risk instead of becoming an inspectable handoff.' },
    ],
    cards: [
      card(
        'Start the week with product evidence',
        'Combine supplied customer notes, roadmap context, and release state into a concise product brief with risks, owners, and decisions that need review.',
        'briefing', 'Product employee · evidence brief',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/linear-icon.svg', 'Linear'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Turn customer calls into research',
        'Transform call notes and support excerpts into themes, quotes, objections, and unanswered questions a product owner can verify before prioritizing.',
        'records', 'Research employee · sourced synthesis',
        trio(['/integration-logos/zoom.svg', 'Zoom'], ['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/gong.png', 'Gong']),
      ),
      card(
        'Prepare one bounded repository change',
        'Convert a narrow product issue into a proposed branch, inspectable diff, and check summary while merge and release decisions stay outside the run.',
        'project', 'Engineering employee · reviewable patch',
        trio(['/integration-logos/github-icon.svg', 'GitHub'], ['/integration-logos/sentry-icon.svg', 'Sentry'], ['/integration-logos/linear-icon.svg', 'Linear']),
      ),
      card(
        'Draft the launch campaign around evidence',
        'Prepare positioning, customer proof, channel drafts, and a launch checklist from supplied product context without posting or scheduling anything.',
        'growth', 'Growth employee · drafted not published',
        trio(['/integration-logos/linkedin-icon.svg', 'LinkedIn'], ['/integration-logos/twitter.svg', 'X'], ['/integration-logos/customerio-icon.svg', 'Customer.io']),
      ),
      card(
        'Summarize support escalation risk',
        'Prepare a weekly digest of recurring customer friction, affected accounts, and recommended follow-ups for the team to inspect before acting.',
        'briefing', 'Operations employee · escalation digest',
        trio(['/integration-logos/slack-icon.svg', 'Slack'], ['/integration-logos/hubspot.svg', 'HubSpot'], ['/integration-logos/google-gmail.svg', 'Gmail']),
      ),
      card(
        'Hand off renewal-risk evidence',
        'Assemble account usage notes, invoice context, and open objections into a reviewable handoff for customer-facing owners; outreach remains separate.',
        'finance', 'Revenue employee · evidence handoff',
        trio(['/integration-logos/salesforce.svg', 'Salesforce'], ['/integration-logos/stripe.svg', 'Stripe'], ['/integration-logos/googlesheets.svg', 'Google Sheets']),
      ),
    ],
  },
  agencies: {
    eyebrow: 'Client delivery system',
    title: 'The repeatable client workflows agencies usually hold in their heads.',
    lead: 'Standardize research, reporting, campaign drafts, delivery plans, and invoice preparation across client accounts. Client credentials, publishing, sending, and payment stay human decisions.',
    painPoints: [
      { title: 'Every client report is rebuilt', description: 'Account teams repeatedly collect metrics, delivery notes, blockers, and proof before they can write the client-facing summary.' },
      { title: 'Delivery context lives in too many tools', description: 'Scope, deadlines, campaign decisions, files, and handoff status fragment across client channels and project systems.' },
      { title: 'Invoices wait on evidence collection', description: 'Billable work, expenses, and reconciliation notes are often assembled after the work instead of being prepared as delivery happens.' },
    ],
    cards: [
      card(
        'Open every account with the same brief',
        'Prepare a client-specific operating brief from supplied goals, constraints, active channels, deadlines, and the evidence a strategist still needs.',
        'briefing', 'Strategy employee · client context brief',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/google-drive.svg', 'Google Drive'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Prepare weekly client reporting',
        'Turn supplied metrics and delivery notes into a client-ready report draft with wins, misses, blockers, and the numbers that need verification.',
        'records', 'Account employee · report draft',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/posthog-icon.svg', 'PostHog'], ['/integration-logos/hubspot.svg', 'HubSpot']),
      ),
      card(
        'Draft campaigns inside the approved lane',
        'Prepare channel-specific copy, creative angles, audience notes, and compliance questions from the approved brief without publishing anything.',
        'growth', 'Marketing employee · approval queue',
        trio(['/integration-logos/meta.svg', 'Meta'], ['/integration-logos/google-ads.svg', 'Google Ads'], ['/integration-logos/linkedin-icon.svg', 'LinkedIn']),
      ),
      card(
        'Convert scope into a delivery plan',
        'Break a client request into milestones, owners, dependencies, and status cadence so the account lead can review what is realistic before promising it.',
        'project', 'Delivery employee · scoped plan',
        trio(['/integration-logos/asana-icon.svg', 'Asana'], ['/integration-logos/clickup.svg', 'ClickUp'], ['/integration-logos/linear-icon.svg', 'Linear']),
      ),
      card(
        'Prepare invoices and reconciliation notes',
        'Assemble approved billable work, expenses, and payment status into invoice drafts and reconciliation notes; sending and collection remain human.',
        'invoice', 'Finance employee · invoice draft',
        trio(['/integration-logos/stripe.svg', 'Stripe'], ['/integration-logos/quickbooks.svg', 'QuickBooks'], ['/integration-logos/paypal.svg', 'PayPal']),
      ),
      card(
        'Package the client handoff cleanly',
        'Create a final handoff checklist with source links, open risks, the accounts to transfer (names only, no secrets), and the decisions the client or account owner still owns.',
        'records', 'Operations employee · handoff packet',
        trio(['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/confluence.svg', 'Confluence'], ['/integration-logos/googledocs.svg', 'Google Docs']),
      ),
    ],
  },
  startups: {
    eyebrow: 'Lean company leverage',
    title: 'The operating loop a small startup never has enough people for.',
    lead: 'Use one bounded employee workflow at a time for product evidence, launch preparation, customer research, repository help, and operating reviews. Setup, judgment, publishing, and external action stay with the team.',
    painPoints: [
      { title: 'The founder becomes the operating bottleneck', description: 'Inbox triage, investor updates, launch coordination, research synthesis, and weekly review all compete with product work.' },
      { title: 'Customer evidence never compounds', description: 'Interviews, inbound feedback, objections, and quotes stay scattered, so roadmap decisions rely on memory instead of inspectable synthesis.' },
      { title: 'Small launches carry repeated coordination cost', description: 'Even a narrow launch needs proof, copy, verification, owners, and rollback thinking that small teams rarely have time to structure.' },
    ],
    cards: [
      card(
        'Start with the founder briefing',
        'Combine supplied inbox, calendar, product, and pipeline notes into a short brief that separates urgent decisions from work that can wait.',
        'briefing', 'Operations employee · founder brief',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/google-calendar.svg', 'Google Calendar'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Prepare the investor update evidence',
        'Assemble metrics, shipped work, customer proof, and open risks into a draft update the founder can correct before anything is sent.',
        'finance', 'Operations employee · investor update draft',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/baremetrics.svg', 'Baremetrics'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Turn launch notes into a checklist',
        'Prepare release copy, channel drafts, owners, verification steps, and rollback questions from one launch brief without publishing or deploying.',
        'growth', 'Growth employee · launch checklist',
        trio(['/integration-logos/github-icon.svg', 'GitHub'], ['/integration-logos/vercel.svg', 'Vercel'], ['/integration-logos/linkedin-icon.svg', 'LinkedIn']),
      ),
      card(
        'Synthesize customer discovery',
        'Turn interview notes and inbound feedback into pains, objections, exact quotes, and opportunities a founder can inspect before changing roadmap.',
        'records', 'Research employee · discovery synthesis',
        trio(['/integration-logos/zoom.svg', 'Zoom'], ['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/granola.png', 'Granola']),
      ),
      card(
        'Prepare one small repository patch',
        'Scope a narrow issue into a branch, diff, and check report for review. The employee does not merge, release, or bypass branch protection.',
        'project', 'Engineering employee · scoped patch',
        trio(['/integration-logos/github-icon.svg', 'GitHub'], ['/integration-logos/sentry-icon.svg', 'Sentry'], ['/integration-logos/vercel.svg', 'Vercel']),
      ),
      card(
        'Close the week with an operating review',
        'Prepare a short review of shipped work, blocked work, user evidence, cash or cost notes, and the one decision the team should make next.',
        'briefing', 'Operations employee · operating review',
        trio(['/integration-logos/linear-icon.svg', 'Linear'], ['/integration-logos/slack-icon.svg', 'Slack'], ['/integration-logos/googlesheets.svg', 'Google Sheets']),
      ),
    ],
  },
  'engineering-teams': {
    eyebrow: 'Repository workflow',
    title: 'The focused coding workflows engineering teams can actually inspect.',
    lead: 'Delegate narrow repository work as proposed branches, migration plans, release evidence, incident packets, and documentation drafts. Approval, merge, deployment, and production recovery remain human-controlled.',
    painPoints: [
      { title: 'Small issues interrupt senior engineers', description: 'Narrow fixes, regression triage, documentation handoffs, and release evidence are important but expensive when they break deep work.' },
      { title: 'Release readiness is reconstructed manually', description: 'Included changes, validation output, unresolved risk, rollback ownership, and approval status are spread across the team.' },
      { title: 'Incident evidence arrives fragmented', description: 'Alerts, timestamps, affected surfaces, mitigation notes, and customer impact need a timeline before the team can review the response.' },
    ],
    cards: [
      card(
        'Move a scoped issue toward a pull request',
        'Transform a narrow issue with acceptance criteria into a proposed branch, diff, validation notes, and remaining uncertainty for reviewer inspection.',
        'project', 'Coding employee · pull request preparation',
        trio(['/integration-logos/github-icon.svg', 'GitHub'], ['/integration-logos/linear-icon.svg', 'Linear'], ['/integration-logos/sentry-icon.svg', 'Sentry']),
      ),
      card(
        'Triage a failing test or regression',
        'Prepare the smallest reproducible evidence pack: failing check, suspect diff, logs supplied to the workspace, and a bounded fix proposal.',
        'records', 'Coding employee · regression evidence',
        trio(['/integration-logos/github-icon.svg', 'GitHub'], ['/integration-logos/sentry-icon.svg', 'Sentry'], ['/integration-logos/cloudflare-icon.svg', 'Cloudflare']),
      ),
      card(
        'Draft the migration plan before execution',
        'Break a schema, dependency, or infrastructure migration into ordered steps, verification gates, rollback notes, and owner approvals.',
        'project', 'Engineering employee · migration plan',
        trio(['/integration-logos/github-icon.svg', 'GitHub'], ['/integration-logos/supabase.svg', 'Supabase'], ['/integration-logos/neon-icon.svg', 'Neon']),
      ),
      card(
        'Assemble release readiness evidence',
        'Prepare a release checklist with included changes, validation output, unresolved risk, rollback owner, and the decision a release captain still owns.',
        'briefing', 'Release employee · readiness checklist',
        trio(['/integration-logos/vercel.svg', 'Vercel'], ['/integration-logos/cloudflare-icon.svg', 'Cloudflare'], ['/integration-logos/github-icon.svg', 'GitHub']),
      ),
      card(
        'Package incident evidence without acting',
        'Collect supplied alerts, timestamps, affected surfaces, and mitigations into a timeline draft while paging, production changes, and customer updates stay human.',
        'records', 'Incident employee · timeline draft',
        trio(['/integration-logos/sentry-icon.svg', 'Sentry'], ['/integration-logos/slack-icon.svg', 'Slack'], ['/integration-logos/posthog-icon.svg', 'PostHog']),
      ),
      card(
        'Return the documentation handoff',
        'Turn accepted implementation details into a concise docs patch, migration note, or operator checklist that can be reviewed with the code change.',
        'briefing', 'Documentation employee · handoff draft',
        trio(['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/confluence.svg', 'Confluence'], ['/integration-logos/github-icon.svg', 'GitHub']),
      ),
    ],
  },
  'operations-teams': {
    eyebrow: 'Repeatable operations',
    title: 'The checklists and evidence packets operations teams keep rewriting.',
    lead: 'Convert repeated processes into reviewable runbooks, handoffs, readiness notes, recovery drafts, vendor evidence, and operating reviews while keeping accountability and sensitive decisions visible.',
    painPoints: [
      { title: 'Process knowledge lives in people’s heads', description: 'Repeated operational work depends on memory, scattered docs, and informal handoffs until someone writes the runbook down.' },
      { title: 'Handoffs lose owners and evidence', description: 'Open work, deadlines, dependencies, credentials inventory, and unresolved decisions are easy to miss when responsibility changes.' },
      { title: 'Vendor evidence is assembled too late', description: 'Contracts, receipts, invoice state, and account notes become urgent only when payment, audit, or renewal questions appear.' },
    ],
    cards: [
      card(
        'Turn process notes into a runbook',
        'Transform accurate source notes into numbered steps, owners, escalation points, missing evidence, and review questions before it becomes procedure.',
        'records', 'Operations employee · runbook draft',
        trio(['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/confluence.svg', 'Confluence'], ['/integration-logos/googledocs.svg', 'Google Docs']),
      ),
      card(
        'Prepare the recurring handoff checklist',
        'Create a practical handoff with open work, owners, deadlines, dependencies, and the exact items the next operator must verify.',
        'project', 'Operations employee · handoff checklist',
        trio(['/integration-logos/slack-icon.svg', 'Slack'], ['/integration-logos/asana-icon.svg', 'Asana'], ['/integration-logos/googlesheets.svg', 'Google Sheets']),
      ),
      card(
        'Assemble vendor and invoice evidence',
        'Collect supplied contracts, receipts, invoice state, and account notes into a reconciliation packet; payment and vendor communication remain separate.',
        'invoice', 'Finance employee · vendor evidence packet',
        trio(['/integration-logos/google-drive.svg', 'Google Drive'], ['/integration-logos/quickbooks.svg', 'QuickBooks'], ['/integration-logos/xero.svg', 'Xero']),
      ),
      card(
        'Prepare readiness notes before launch',
        'Turn launch or migration inputs into a readiness checklist with owners, monitoring, rollback questions, missing approvals, and unresolved risk.',
        'briefing', 'Operations employee · readiness review',
        trio(['/integration-logos/github-icon.svg', 'GitHub'], ['/integration-logos/cloudflare-icon.svg', 'Cloudflare'], ['/integration-logos/sentry-icon.svg', 'Sentry']),
      ),
      card(
        'Draft recovery steps from incident evidence',
        'Prepare a recovery runbook draft from supplied incident notes and system context, clearly separating verified facts from assumptions.',
        'records', 'Operations employee · recovery draft',
        trio(['/integration-logos/slack-icon.svg', 'Slack'], ['/integration-logos/sentry-icon.svg', 'Sentry'], ['/integration-logos/googledocs.svg', 'Google Docs']),
      ),
      card(
        'Close the loop with a metrics review',
        'Prepare a weekly operations review that connects recurring work, exceptions, service metrics, and the next decision instead of hiding accountability.',
        'finance', 'Operations employee · metrics review',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/airtable.svg', 'Airtable'], ['/integration-logos/posthog-icon.svg', 'PostHog']),
      ),
    ],
  },
  'solo-founders': {
    eyebrow: 'One-person company',
    title: 'The small team workflow a solo founder can still control.',
    lead: 'Prepare founder briefings, product research, launch drafts, small repository patches, finance evidence, and weekly reviews without pretending the software replaces judgment, setup, approval, or external action.',
    painPoints: [
      { title: 'Sales stop during delivery weeks', description: 'Pipeline preparation, launch drafts, and follow-up queues pause exactly when client or product work becomes busy.' },
      { title: 'Feedback never becomes product evidence', description: 'Customer messages, interviews, and support notes accumulate faster than one person can synthesize them into decisions.' },
      { title: 'Finance evidence becomes a later scramble', description: 'Invoices, receipts, revenue notes, and tax evidence are easy to postpone until the accountant or deadline forces the work.' },
    ],
    cards: [
      card(
        'See the company in one morning brief',
        'Prepare a short brief from supplied inbox, calendar, product, and customer notes with what needs you now and what can safely wait.',
        'briefing', 'Operations employee · morning brief',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/google-calendar.svg', 'Google Calendar'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Turn feedback into product evidence',
        'Synthesize customer messages, interviews, and support notes into pains, requests, exact quotes, and what remains uncertain before roadmap decisions.',
        'records', 'Research employee · feedback synthesis',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/zoom.svg', 'Zoom'], ['/integration-logos/googledocs.svg', 'Google Docs']),
      ),
      card(
        'Prepare the launch before publishing',
        'Draft positioning, channel copy, proof points, verification steps, and a launch checklist while posting, email sending, and deployment remain manual.',
        'growth', 'Growth employee · launch draft',
        trio(['/integration-logos/linkedin-icon.svg', 'LinkedIn'], ['/integration-logos/twitter.svg', 'X'], ['/integration-logos/vercel.svg', 'Vercel']),
      ),
      card(
        'Get one narrow code change prepared',
        'Turn one small product issue into a proposed branch and check summary you can inspect quickly, without merge or release authority.',
        'project', 'Engineering employee · small patch',
        trio(['/integration-logos/github-icon.svg', 'GitHub'], ['/integration-logos/sentry-icon.svg', 'Sentry'], ['/integration-logos/vercel.svg', 'Vercel']),
      ),
      card(
        'Keep finance evidence organized',
        'Assemble invoices, receipts, revenue notes, and tax evidence into a reviewable packet for your books or accountant; filing and payment stay human.',
        'finance', 'Finance employee · records packet',
        trio(['/integration-logos/stripe.svg', 'Stripe'], ['/integration-logos/quickbooks.svg', 'QuickBooks'], ['/integration-logos/google-drive.svg', 'Google Drive']),
      ),
      card(
        'End the week with one clear decision',
        'Prepare a concise weekly review of shipped work, customer evidence, cost, pipeline, and the single decision that would unblock the next week.',
        'briefing', 'Operations employee · weekly review',
        trio(['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/linear-icon.svg', 'Linear']),
      ),
    ],
  },
  freelancers: {
    eyebrow: 'First hires',
    title: 'The back office a one-person business can review.',
    lead: 'Start with small employee systems that prepare the work around client delivery: pipeline, planning, invoicing, follow-up, and tax evidence. Shiba prepares the artifact; the final send, publish, payment, and filing decisions stay human.',
    painPoints: [
      { title: 'Sales pause when client work gets busy', description: 'Prospecting and follow-up are easiest to delay during delivery, which leaves the pipeline empty when the project ends.' },
      { title: 'Invoice follow-up is easy to postpone', description: 'Payment reminders, reconciliation, and escalation decisions keep slipping even when the evidence is already available.' },
      { title: 'Every inbox message looks urgent', description: 'Only a few messages truly need the owner, but finding them still requires reading through everything else.' },
    ],
    cards: [
      card(
        'Start the day with a client brief',
        'Turn supplied inbox, calendar, and client notes into a two-minute morning brief with what needs you, what can wait, and what requires approval.',
        'briefing', 'Operations employee · daily brief',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/google-calendar.svg', 'Google Calendar'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Keep the pipeline moving',
        'Prepare a bounded outreach list, draft personalized follow-ups from supplied positioning, and return a review queue before anything is sent.',
        'growth', 'Growth employee · review before sending',
        trio(['/integration-logos/linkedin-icon.svg', 'LinkedIn'], ['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/googlesheets.svg', 'Google Sheets']),
      ),
      card(
        'Turn a client thread into a plan',
        'Convert a scoped client request into owners, dates, risks, and a weekly status recap your client-facing reviewer can inspect.',
        'project', 'Operations employee · client delivery plan',
        trio(['/integration-logos/slack-icon.svg', 'Slack'], ['/integration-logos/discord-icon.svg', 'Discord'], ['/integration-logos/linear-icon.svg', 'Linear']),
      ),
      card(
        'Draft invoices from approved work',
        'Turn approved billable hours, orders, and quotes into invoice drafts and reconciliation notes. Sending and payment collection stay with you.',
        'invoice', 'Finance employee · drafted not sent',
        trio(['/integration-logos/stripe.svg', 'Stripe'], ['/integration-logos/quickbooks.svg', 'QuickBooks'], ['/integration-logos/googlesheets.svg', 'Google Sheets']),
      ),
      card(
        'Build the receivables follow-up queue',
        'List what is late from a supplied invoice export, prepare a polite reminder for each invoice, and keep the decision to send or escalate with the owner.',
        'finance', 'Finance employee · human approval queue',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/stripe.svg', 'Stripe'], ['/integration-logos/quickbooks.svg', 'QuickBooks']),
      ),
      card(
        'Assemble tax evidence, not tax advice',
        'Collect supplied books, receipts, and deductible-expense notes into a reviewable evidence packet for your accountant or tax workflow.',
        'records', 'Finance employee · tax evidence packet',
        trio(['/integration-logos/google-drive.svg', 'Google Drive'], ['/integration-logos/quickbooks.svg', 'QuickBooks'], ['/integration-logos/googlesheets.svg', 'Google Sheets']),
      ),
    ],
  },
  'e-commerce': {
    eyebrow: 'Store operations',
    title: 'The listing and support work online stores keep rebuilding.',
    lead: 'Prepare product copy, catalog checks, support reply drafts, and stock notes as reviewable drafts. Publishing listings, sending customer messages, changing prices, and issuing refunds stay with your team.',
    painPoints: [
      { title: 'Listings drift out of date', description: 'Specs, sizes, images, and prices change in several places, so product pages fall behind the catalog export.' },
      { title: 'Support replies repeat themselves', description: 'The same shipping, return, and sizing questions arrive daily, and each reply is written from scratch.' },
      { title: 'Stock signals arrive late', description: 'Low-stock and slow-moving items surface after a sale fails, not during the weekly review.' },
    ],
    cards: [
      card(
        'Draft product descriptions from specs',
        'Turn a supplied spec sheet and brand notes into a product description draft, with the facts it used listed beside it for the merchandiser to check.',
        'records', 'Merchandising employee · listing draft',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/shopify.svg', 'Shopify'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Audit a catalog export for gaps',
        'Flag listings with missing sizes, images, alt text, or conflicting prices in an export your team provides, grouped by how many products each issue touches.',
        'records', 'Operations employee · catalog audit',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/shopify.svg', 'Shopify'], ['/integration-logos/airtable.svg', 'Airtable']),
      ),
      card(
        'Draft support replies for each question type',
        'Prepare reply options for shipping, returns, and sizing questions from your written policies, leaving the agent to edit and send each message.',
        'briefing', 'Support employee · reply drafts',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/slack-icon.svg', 'Slack'], ['/integration-logos/hubspot.svg', 'HubSpot']),
      ),
      card(
        'Summarize weekly stock and sales notes',
        'Turn a supplied sales export into a short note on fast movers, slow stock, and the items that need a purchasing decision from a person.',
        'finance', 'Operations employee · stock note',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/shopify.svg', 'Shopify'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Brief a seasonal campaign from your offer and dates',
        'Prepare a campaign brief from the offer, audience, product list, and dates you supply, plus a channel checklist that a marketer approves before anything goes live.',
        'growth', 'Marketing employee · seasonal brief',
        trio(['/integration-logos/klaviyo.png', 'Klaviyo'], ['/integration-logos/instagram-icon.svg', 'Instagram'], ['/integration-logos/meta.svg', 'Meta']),
      ),
      card(
        'Prepare a monthly returns review',
        'Summarize supplied return reasons into a review with patterns, affected product names, and open questions. Refund decisions remain with the store owner.',
        'records', 'Operations employee · returns review',
        trio(['/integration-logos/shopify.svg', 'Shopify'], ['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
    ],
  },
  'real-estate': {
    eyebrow: 'Listings and leads',
    title: 'The listing and follow-up work agents do between showings.',
    lead: 'Prepare listing copy, buyer follow-ups, tour summaries, and area research for agents to review. Client messages, compliance checks, offers, and contracts stay with licensed people.',
    painPoints: [
      { title: 'Listing copy is written under deadline', description: 'Seller facts and feature notes must become polished copy on the day a listing goes live, which leaves little room for checking.' },
      { title: 'Tour feedback gets lost', description: 'Buyer comments from showings stay in voice notes and texts, so the follow-up arrives late or generic.' },
      { title: 'Area questions take hours', description: 'Schools, transit, and local developments are researched one at a time for each client conversation.' },
    ],
    cards: [
      card(
        'Draft a listing description from supplied facts',
        'Turn seller-supplied facts and feature notes into a listing description draft, with each claim tied to its source note so the agent can verify it before publishing.',
        'records', 'Listing employee · description draft',
        trio(['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Summarize tour feedback for follow-up',
        'Convert showing notes into a structured summary of what each buyer liked, objected to, and asked about, ready for the agent to act on.',
        'briefing', 'Client employee · tour summary',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/google-calendar.svg', 'Google Calendar'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Draft buyer follow-ups for the agent to send',
        'Prepare a follow-up draft per buyer from the tour summary and listing facts. There is no send action, and any question the agent must answer personally is flagged.',
        'briefing', 'Client employee · follow-up drafts',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/google-calendar.svg', 'Google Calendar'], ['/integration-logos/googledocs.svg', 'Google Docs']),
      ),
      card(
        'Research the neighborhood with sources',
        'Compile school, transit, and local development notes from sources you supply or permit, listing each source and date so the agent can verify them.',
        'records', 'Research employee · area notes',
        trio(['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Build a weekly pipeline recap',
        'Summarize listings, showings, and open offers from supplied notes into a one-page recap with the next actions each agent owns.',
        'finance', 'Operations employee · pipeline recap',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/google-calendar.svg', 'Google Calendar'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Prepare a listing launch checklist',
        'Turn the photo, disclosure, and marketing steps for a listing into a checklist with owners and due dates. Disclosure and compliance decisions stay with the licensed agent.',
        'project', 'Operations employee · launch checklist',
        trio(['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/google-drive.svg', 'Google Drive'], ['/integration-logos/googledocs.svg', 'Google Docs']),
      ),
    ],
  },
  'consulting-coaching': {
    eyebrow: 'Advisory practice',
    title: 'The client admin that eats consulting and coaching time.',
    lead: 'Prepare intake briefs, session recaps, proposal outlines, and follow-up notes for the practitioner to review. Advice, fees, contracts, and every message to a client stay with the practitioner.',
    painPoints: [
      { title: 'Intake notes are scattered', description: 'Forms, emails, and first-call notes live in separate places, so the practitioner re-reads everything before each engagement.' },
      { title: 'Recaps arrive late', description: 'Session summaries and action items are written hours later, if at all, and clients lose the thread between calls.' },
      { title: 'Proposals start from scratch', description: 'Scope language, deliverables, and timelines are rebuilt for each prospect instead of reusing approved structure.' },
    ],
    cards: [
      card(
        'Assemble an intake brief',
        'Combine the intake form, first-call notes, and goals a client supplied into a one-page brief with open questions marked for the practitioner.',
        'briefing', 'Practice employee · intake brief',
        trio(['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Draft a session recap and action items',
        'Turn a transcript or your notes into a recap draft with agreed actions, owners, and quotes, for you to correct before anything goes to the client.',
        'records', 'Practice employee · session recap',
        trio(['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/google-calendar.svg', 'Google Calendar'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Outline a proposal from scope notes',
        'Prepare a proposal outline with objectives, deliverables, and timeline from your scope notes, leaving fees and terms as blanks for you to set.',
        'project', 'Practice employee · proposal outline',
        trio(['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/googlesheets.svg', 'Google Sheets']),
      ),
      card(
        'Track commitments across engagements',
        'Keep a list of what each client agreed to, the due dates, and what is waiting on the client, drawn from notes you supply.',
        'finance', 'Practice employee · commitment tracker',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Prepare a monthly client review',
        'Summarize progress against the goals a client set, with evidence from session notes and open risks for the practitioner to discuss.',
        'briefing', 'Practice employee · monthly review',
        trio(['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/google-calendar.svg', 'Google Calendar']),
      ),
      card(
        'Draft a reading list from approved sources',
        'Compile reading or exercise suggestions from materials you approve, with source details so you can check every item before sharing it.',
        'records', 'Practice employee · reading list',
        trio(['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/google-drive.svg', 'Google Drive']),
      ),
    ],
  },
  'accounting-finance': {
    eyebrow: 'Close and evidence',
    title: 'The close and reconciliation packets finance teams assemble by hand.',
    lead: 'Organize exports, list open items, and draft commentary so a qualified accountant can review faster. Posting entries, filing returns, approving payments, and final figures stay with qualified people.',
    painPoints: [
      { title: 'Month-end starts with searching', description: 'Bank, ledger, and invoice exports arrive in different formats, so the first days of a close go to finding the right files.' },
      { title: 'Unmatched items linger', description: 'Small reconciling differences stay open for weeks because nobody keeps a clear list of what is still unexplained.' },
      { title: 'Variance questions come late', description: 'Commentary on why numbers moved is written in a rush after leadership asks, instead of being drafted alongside the close.' },
    ],
    cards: [
      card(
        'Build the close checklist from your steps',
        'Turn your documented close procedure into a dated checklist with owners, dependencies, and sign-off points for the controller to confirm.',
        'project', 'Finance employee · close checklist',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/google-calendar.svg', 'Google Calendar']),
      ),
      card(
        'Organize exports into a reconciliation packet',
        'Sort supplied bank and ledger exports by account and period, then list the items that do not match, with the source reference for each.',
        'records', 'Finance employee · reconciliation packet',
        trio(['/integration-logos/quickbooks.svg', 'QuickBooks'], ['/integration-logos/xero.svg', 'Xero'], ['/integration-logos/googlesheets.svg', 'Google Sheets']),
      ),
      card(
        'Flag unmatched items and missing support',
        'Point out transactions without a receipt, duplicate lines, or dates outside the period in supplied exports, for an accountant to investigate.',
        'finance', 'Finance employee · exception list',
        trio(['/integration-logos/xero.svg', 'Xero'], ['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/google-drive.svg', 'Google Drive']),
      ),
      card(
        'Draft variance commentary with figures cited',
        'Explain the main movements between two supplied reports, citing each figure used, and mark any explanation that needs confirmation from the budget owner.',
        'finance', 'Finance employee · variance notes',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/quickbooks.svg', 'QuickBooks']),
      ),
      card(
        'Summarize open items for the controller',
        'Produce a short list of open reconciling items, owners, and the decision each one needs before the books are final.',
        'briefing', 'Finance employee · open items',
        trio(['/integration-logos/slack-icon.svg', 'Slack'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/googlesheets.svg', 'Google Sheets']),
      ),
      card(
        'Keep an evidence index by period',
        'Index supplied support documents by control and period so a reviewer can find each file quickly. The index is a finder, not an attestation.',
        'records', 'Finance employee · evidence index',
        trio(['/integration-logos/google-drive.svg', 'Google Drive'], ['/integration-logos/dropbox.svg', 'Dropbox'], ['/integration-logos/googledocs.svg', 'Google Docs']),
      ),
    ],
  },
  'marketing-teams': {
    eyebrow: 'Demand engine',
    title: 'The campaign prep and reporting marketing teams rebuild every sprint.',
    lead: 'Prepare campaign briefs, content calendars, channel drafts, and performance summaries from goals and data you supply. Human review and approval cover copy, budgets, and every publish or send.',
    painPoints: [
      { title: 'Briefs are inconsistent', description: 'Each campaign starts from a different document, so audience, message, and success criteria are missing or repeated.' },
      { title: 'Reporting is copied by hand', description: 'Metrics move from ad platforms and analytics into slides and emails manually, and errors surface after the meeting.' },
      { title: 'Content plans drift from goals', description: 'Calendars fill with ideas that do not tie back to the quarter’s priorities, so review turns into reshuffling.' },
    ],
    cards: [
      card(
        'Draft a campaign brief from the goal',
        'Turn a supplied goal and audience notes into a brief with the message, offer, channels, and success criteria, for the marketer to approve.',
        'briefing', 'Marketing employee · campaign brief',
        trio(['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Plan a content calendar from themes',
        'Lay out supplied themes and dates into a weekly calendar with formats, owners, and dependencies, leaving the final mix to the marketing lead.',
        'project', 'Marketing employee · content calendar',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/google-calendar.svg', 'Google Calendar']),
      ),
      card(
        'Adapt one message for each channel',
        'Prepare channel-specific drafts from an approved message, respecting the length and tone notes your team supplies, without publishing any of them.',
        'growth', 'Marketing employee · channel drafts',
        trio(['/integration-logos/linkedin-icon.svg', 'LinkedIn'], ['/integration-logos/twitter.svg', 'X'], ['/integration-logos/instagram-icon.svg', 'Instagram']),
      ),
      card(
        'Summarize a performance export',
        'Turn a supplied export into a short report of what moved, with each number labeled as supplied so anyone can check it against the source.',
        'finance', 'Marketing employee · performance summary',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/meta.svg', 'Meta'], ['/integration-logos/google-ads.svg', 'Google Ads']),
      ),
      card(
        'Review ad copy against brand notes',
        'Check supplied ad drafts against your brand and claims guidelines, and list the lines that need legal or brand review. The final approval is human.',
        'records', 'Marketing employee · copy review',
        trio(['/integration-logos/google-ads.svg', 'Google Ads'], ['/integration-logos/meta.svg', 'Meta'], ['/integration-logos/googledocs.svg', 'Google Docs']),
      ),
      card(
        'Write the experiment log',
        'Record each test’s hypothesis, setup, result, and next step from supplied data, so the team can see what it learned and what it has not proven.',
        'records', 'Marketing employee · experiment log',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/google-drive.svg', 'Google Drive']),
      ),
    ],
  },
  'sales-teams': {
    eyebrow: 'Revenue workflow',
    title: 'The account prep that gets squeezed out of selling weeks.',
    lead: 'Prepare account research, call briefs, follow-up drafts, and pipeline recaps for reps to review. Sending messages, updating CRM records, and making pricing or commercial commitments stay with the rep. Sales role templates are in preview.',
    painPoints: [
      { title: 'Reps walk into calls cold', description: 'Account history sits across emails, notes, and past proposals, so a rep spends the morning rebuilding context.' },
      { title: 'Follow-ups wait for the weekend', description: 'Post-call emails are drafted late, after the details have faded, which slows momentum.' },
      { title: 'Pipeline reviews run on memory', description: 'Deal status is reported from recollection rather than from a current, sourced recap.' },
    ],
    cards: [
      card(
        'Research an account from supplied notes',
        'Summarize an account’s history, stakeholders, and open objections from notes and exports you supply, with the source of each point listed.',
        'records', 'Sales employee · account research',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/hubspot.svg', 'HubSpot'], ['/integration-logos/googledocs.svg', 'Google Docs']),
      ),
      card(
        'Prepare a one-page call brief',
        'Turn account research into a brief with goals for the call, questions to ask, and objections to expect, for the rep to adapt before the meeting.',
        'briefing', 'Sales employee · call brief',
        trio(['/integration-logos/google-calendar.svg', 'Google Calendar'], ['/integration-logos/hubspot.svg', 'HubSpot'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Draft a post-call follow-up',
        'Write a follow-up draft from call notes that restates agreed next steps and open questions. The rep edits tone and commitments before anything is sent.',
        'growth', 'Sales employee · follow-up draft',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/slack-icon.svg', 'Slack'], ['/integration-logos/googledocs.svg', 'Google Docs']),
      ),
      card(
        'Build a pipeline recap from exports',
        'Summarize stage, age, and next-step notes from a supplied pipeline export into a recap that flags stalled deals for the sales lead.',
        'finance', 'Sales employee · pipeline recap',
        trio(['/integration-logos/salesforce.svg', 'Salesforce'], ['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/hubspot.svg', 'HubSpot']),
      ),
      card(
        'Prepare a renewal handoff',
        'Assemble usage notes, past objections, and stakeholder history into a handoff document for the account owner to review before any outreach.',
        'project', 'Sales employee · renewal handoff',
        trio(['/integration-logos/salesforce.svg', 'Salesforce'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Draft a lost-deal review',
        'Summarize why supplied deals were lost, using notes and exports, and separate observed reasons from guesses for the sales lead to confirm.',
        'records', 'Sales employee · lost-deal review',
        trio(['/integration-logos/hubspot.svg', 'HubSpot'], ['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/googledocs.svg', 'Google Docs']),
      ),
    ],
  },
  'creators-media': {
    eyebrow: 'Audience and publishing',
    title: 'The research and packaging work creators do after every recording.',
    lead: 'Prepare research briefs, outlines, caption drafts, and publishing checklists from source material you control. Creators keep human review of facts, tone, rights, and what gets published.',
    painPoints: [
      { title: 'Research takes longer than the recording', description: 'Background reading, source checks, and guest bios are gathered from scratch for every episode.' },
      { title: 'Repurposing is an afterthought', description: 'Long-form material is rarely cut into clips, captions, or newsletter sections until the publishing week is already busy.' },
      { title: 'Rights and links get missed', description: 'Music, images, guest permissions, and sponsor links are checked at the last minute, if at all.' },
    ],
    cards: [
      card(
        'Build a research brief with sources',
        'Compile background notes for a topic or guest from sources you supply, listing each source so you can verify facts before recording.',
        'records', 'Research employee · source brief',
        trio(['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/google-drive.svg', 'Google Drive']),
      ),
      card(
        'Outline an episode from the transcript',
        'Draft a structure with segments, timestamps, and quotes from a supplied transcript, leaving the angle and the closing argument to the host.',
        'briefing', 'Editorial employee · episode outline',
        trio(['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Draft caption options in your voice',
        'Write several caption options from a supplied post and voice notes, each marked for the editor to choose, edit, and approve.',
        'growth', 'Social employee · caption options',
        trio(['/integration-logos/instagram-icon.svg', 'Instagram'], ['/integration-logos/youtube-icon.svg', 'YouTube'], ['/integration-logos/twitter.svg', 'X']),
      ),
      card(
        'Suggest repurposing ideas from long-form notes',
        'List clip moments, newsletter sections, and quote cards from a transcript, with timestamps, so the editor decides what to make.',
        'records', 'Editorial employee · repurposing list',
        trio(['/integration-logos/youtube-icon.svg', 'YouTube'], ['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Prepare a publishing checklist',
        'Assemble a per-episode checklist covering links, sponsor copy, guest permissions, and music or image rights for the creator to confirm.',
        'project', 'Editorial employee · publishing checklist',
        trio(['/integration-logos/google-drive.svg', 'Google Drive'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/google-calendar.svg', 'Google Calendar']),
      ),
      card(
        'Group audience questions each week',
        'Group supplied comments and replies into recurring questions and topic ideas, with the original wording kept for context.',
        'briefing', 'Community employee · question themes',
        trio(['/integration-logos/youtube-icon.svg', 'YouTube'], ['/integration-logos/instagram-icon.svg', 'Instagram'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
    ],
  },
  'legal-compliance': {
    eyebrow: 'Governance support',
    title: 'The document review and checklist work legal teams can organize.',
    lead: 'Summarize supplied documents, maintain compliance checklists, and draft review logs for qualified reviewers. Legal judgments, compliance determinations, signatures, and filings stay with qualified people.',
    painPoints: [
      { title: 'Contract review queues grow', description: 'Routine agreements wait behind complex ones, and reviewers reread standard terms before reaching the clauses that matter.' },
      { title: 'Policy checklists go stale', description: 'Owners, due dates, and evidence for recurring obligations live in spreadsheets that nobody reconciles.' },
      { title: 'Review records are rebuilt later', description: 'Who reviewed what, when, and with which open questions is pieced together after an audit request arrives.' },
    ],
    cards: [
      card(
        'Summarize a document for counsel',
        'Produce a clause-by-clause summary of a supplied agreement, flagging terms that a lawyer needs to read. The summary draws no conclusion about enforceability.',
        'records', 'Legal employee · clause summary',
        trio(['/integration-logos/google-drive.svg', 'Google Drive'], ['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Compare a draft against standard terms',
        'List where a supplied draft differs from your approved standard language, quoting both versions so counsel can decide what to accept.',
        'records', 'Legal employee · term comparison',
        trio(['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/google-drive.svg', 'Google Drive'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Maintain a policy obligations checklist',
        'Track each recurring obligation with its owner, due date, and evidence location, drawn from supplied records, and flag anything overdue.',
        'project', 'Compliance employee · obligations checklist',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Draft a review log entry',
        'Write a log entry that records what was reviewed, the version, the reviewer name you provide, and open questions, for the reviewer to sign off.',
        'briefing', 'Compliance employee · review log',
        trio(['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/google-drive.svg', 'Google Drive']),
      ),
      card(
        'Prepare an audit request index',
        'Map supplied evidence files to the requests an auditor sent, so the compliance owner can see what is ready and what is missing.',
        'records', 'Compliance employee · audit index',
        trio(['/integration-logos/google-drive.svg', 'Google Drive'], ['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/dropbox.svg', 'Dropbox']),
      ),
      card(
        'Summarize an approved policy change for staff',
        'Draft a plain-language summary of an approved policy change from the approved text, flagged for legal review before it is shared with staff.',
        'briefing', 'Compliance employee · policy summary',
        trio(['/integration-logos/slack-icon.svg', 'Slack'], ['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/googledocs.svg', 'Google Docs']),
      ),
    ],
  },
  'recruiting-hr': {
    eyebrow: 'People operations',
    title: 'The hiring preparation that is hard to keep consistent.',
    lead: 'Draft job briefs, structured interview guides, and onboarding checklists for HR and hiring managers to review. Candidate evaluation, ranking, rejection, offers, and employment decisions stay with trained people. Shiba does not make automated candidate decisions.',
    painPoints: [
      { title: 'Job briefs drift between rounds', description: 'Each opening is rewritten from an old posting, so requirements and pay notes stop matching the approved role.' },
      { title: 'Interview questions vary by interviewer', description: 'Candidates answer different questions, which makes structured comparison hard and review notes hard to defend.' },
      { title: 'Onboarding depends on one person', description: 'New hires wait for access, equipment, and training because the checklist lives in one manager’s head.' },
    ],
    cards: [
      card(
        'Draft a job brief from the approved role',
        'Turn an approved role scorecard and its responsibilities into a job brief draft. The hiring manager confirms requirements before anything is posted.',
        'briefing', 'HR employee · job brief draft',
        trio(['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/google-drive.svg', 'Google Drive']),
      ),
      card(
        'Write structured interview guides',
        'Prepare a fixed set of questions and what a complete answer covers for each competency, so every candidate is asked the same things.',
        'records', 'HR employee · interview guide',
        trio(['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Build an onboarding checklist',
        'Assemble tasks, owners, and due dates for the first 30 days from your onboarding steps, for HR to confirm before the start date.',
        'project', 'HR employee · onboarding checklist',
        trio(['/integration-logos/google-calendar.svg', 'Google Calendar'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/googlesheets.svg', 'Google Sheets']),
      ),
      card(
        'Draft a plain-language policy explainer',
        'Summarize an approved HR policy in plain language from its approved text, with a note to check local requirements with HR before sharing.',
        'briefing', 'HR employee · policy explainer',
        trio(['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Summarize a training schedule',
        'Turn supplied training dates and owners into a one-page schedule that managers can review and share after HR approves it.',
        'finance', 'HR employee · training schedule',
        trio(['/integration-logos/google-calendar.svg', 'Google Calendar'], ['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Prepare a hiring-process retrospective',
        'Summarize supplied process metrics and feedback from completed rounds into themes and fixes for the HR lead. No individual candidate is scored.',
        'records', 'HR employee · process retrospective',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
    ],
  },
  hospitality: {
    eyebrow: 'Guest and events',
    title: 'The guest, event, and supplier messages hospitality teams answer all day.',
    lead: 'Draft guest reply options, event briefs, and supplier checklists for staff to review and approve. Bookings, payments, refunds, and every message guests see stay with your staff.',
    painPoints: [
      { title: 'Inquiries pile up across channels', description: 'Questions about rooms, tables, and events arrive by email, web forms, and messages, and the same answers get written again.' },
      { title: 'Event briefs are incomplete', description: 'Group and wedding details arrive in pieces, so the events team chases the same facts before planning starts.' },
      { title: 'Supplier changes break service', description: 'Delivery windows, menu changes, and vendor contacts change faster than the checklist that describes them.' },
    ],
    cards: [
      card(
        'Draft reply options for common questions',
        'Write two or three reply options for questions about availability, policies, or parking, drawn from the information you supply, for staff to choose and edit.',
        'growth', 'Guest employee · reply options',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/hubspot.svg', 'HubSpot'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Turn an event inquiry into a one-page brief',
        'Organize headcount, date, room, and dietary notes from an inquiry into a brief, with missing facts marked for the events manager.',
        'briefing', 'Events employee · event brief',
        trio(['/integration-logos/google-calendar.svg', 'Google Calendar'], ['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/googlesheets.svg', 'Google Sheets']),
      ),
      card(
        'Build a supplier checklist for the week',
        'List deliveries, contacts, and cut-off times from supplied notes in one checklist, with items that changed since last week highlighted.',
        'project', 'Operations employee · supplier checklist',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Summarize guest feedback themes',
        'Group supplied guest comments into themes with example wording, so managers can see recurring issues without reading every comment.',
        'records', 'Guest employee · feedback themes',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Prepare a shift handover note',
        'Draft a handover from notes covering open requests, arrivals you flag, and maintenance items for the next manager to confirm.',
        'briefing', 'Operations employee · handover note',
        trio(['/integration-logos/slack-icon.svg', 'Slack'], ['/integration-logos/google-calendar.svg', 'Google Calendar'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Draft a weekly operations report',
        'Summarize occupancy, event, and supplier notes you supply into a short weekly report, with figures labeled as supplied for the general manager to check.',
        'finance', 'Operations employee · weekly report',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/google-calendar.svg', 'Google Calendar']),
      ),
    ],
  },
  'local-business': {
    eyebrow: 'Owner-run business',
    title: 'The admin a local business owner keeps putting off.',
    lead: 'Draft review replies, local posts, quote follow-ups, and service checklists for the owner to approve. Posting, messaging customers, and quoting prices stay with the owner after human review.',
    painPoints: [
      { title: 'Reviews go unanswered', description: 'Customer reviews arrive during busy jobs, and replies are written late or skipped entirely.' },
      { title: 'Quotes go quiet', description: 'Open estimates lose momentum because follow-ups are remembered only when the owner has time for them.' },
      { title: 'Local posts are rare', description: 'Seasonal work, new services, and events go unshared because writing about them takes time the owner does not have.' },
    ],
    cards: [
      card(
        'Draft replies to customer reviews',
        'Write reply drafts in the tone the owner supplies for each review, thanking the customer and flagging any issue that needs a personal reply from the owner.',
        'growth', 'Customer employee · review replies',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/google-calendar.svg', 'Google Calendar'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Write a local post from a job note',
        'Turn a supplied job note or seasonal offer into a short local post draft with a caption suggestion, for the owner to approve before it goes up.',
        'growth', 'Marketing employee · local post',
        trio(['/integration-logos/instagram-icon.svg', 'Instagram'], ['/integration-logos/linkedin-icon.svg', 'LinkedIn'], ['/integration-logos/googledocs.svg', 'Google Docs']),
      ),
      card(
        'Track open quotes and draft follow-ups',
        'List quotes still awaiting a decision with their dates, and draft a polite follow-up for each one that the owner reviews before sending.',
        'finance', 'Operations employee · quote follow-ups',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Keep service checklists current',
        'Update a service checklist for a job type from the notes you supply, listing materials, steps, and safety reminders for the owner to confirm.',
        'project', 'Operations employee · service checklist',
        trio(['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/google-drive.svg', 'Google Drive']),
      ),
      card(
        'Summarize jobs from the past week',
        'Turn job notes into a short summary of completed work, open items, and customer comments, so the owner can plan the coming week.',
        'briefing', 'Operations employee · weekly summary',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/slack-icon.svg', 'Slack'], ['/integration-logos/google-calendar.svg', 'Google Calendar']),
      ),
      card(
        'Draft a seasonal reminder for past customers',
        'Write a reminder message for a seasonal service from a supplied customer list. The owner approves it and sends it through their own tools.',
        'growth', 'Customer employee · seasonal reminder',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
    ],
  },
};
