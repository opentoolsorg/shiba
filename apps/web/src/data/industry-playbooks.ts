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
        'Convert a narrow product issue into an approved branch, inspectable diff, and check summary while merge and release decisions stay outside the run.',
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
    lead: 'Standardize research, reporting, campaign drafts, delivery plans, and invoice preparation across client accounts while keeping client credentials, publishing, sending, and payment decisions outside the template.',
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
        'Create a final handoff checklist with source links, open risks, credentials inventory, and the decisions the client or account owner still owns.',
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
        'finance', 'Operations employee · evidence packet',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/baremetrics.svg', 'Baremetrics'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Turn launch notes into a checklist',
        'Prepare release copy, channel drafts, owners, verification steps, and rollback questions from one launch brief without publishing or deploying.',
        'growth', 'Growth employee · launch draft',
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
        'briefing', 'Operations employee · weekly review',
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
        'invoice', 'Finance employee · evidence packet',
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
        'finance', 'Operations employee · weekly review',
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
        'briefing', 'Operations employee · founder brief',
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
        'finance', 'Finance employee · evidence packet',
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
      { title: 'Invoice follow-up is emotionally easy to postpone', description: 'Payment reminders, reconciliation, and escalation decisions keep slipping even when the evidence is already available.' },
      { title: 'The inbox masquerades as urgent work', description: 'Only a few messages truly need the owner, but finding them still requires reading through everything else.' },
    ],
    cards: [
      card(
        'Start with a leadership briefing',
        'Turn inbox, calendar, and client notes into a two-minute morning brief with what needs you, what can wait, and what requires approval.',
        'briefing', 'Operations employee · connected context',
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
        'Prepare invoices with payment links',
        'Turn approved billable hours, orders, and quotes into invoice drafts and reconciliation notes. Sending and payment collection stay separate.',
        'invoice', 'Finance employee · drafted not sent',
        trio(['/integration-logos/stripe.svg', 'Stripe'], ['/integration-logos/quickbooks.svg', 'QuickBooks'], ['/integration-logos/googlesheets.svg', 'Google Sheets']),
      ),
      card(
        'Build the receivables follow-up queue',
        'See what is late, prepare a polite reminder for each invoice, and keep the decision to send or escalate with the owner.',
        'finance', 'Finance employee · human approval queue',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/stripe.svg', 'Stripe'], ['/integration-logos/quickbooks.svg', 'QuickBooks']),
      ),
      card(
        'Assemble tax evidence, not tax advice',
        'Collect supplied books, receipts, and deductible-expense notes into a reviewable evidence packet for your accountant or tax workflow.',
        'records', 'Finance employee · evidence packet',
        trio(['/integration-logos/google-drive.svg', 'Google Drive'], ['/integration-logos/quickbooks.svg', 'QuickBooks'], ['/integration-logos/googlesheets.svg', 'Google Sheets']),
      ),
    ],
  },
};

export const industryArt = {
  briefing: '/assets/marketing/industry-cards/agent-network-briefing.webp',
  project: '/assets/marketing/industry-cards/agent-network-project.webp',
  invoice: '/assets/marketing/industry-cards/agent-network-invoice.webp',
  records: '/assets/marketing/industry-cards/agent-network-records.webp',
  finance: '/assets/marketing/industry-cards/agent-network-finance.webp',
  growth: '/assets/marketing/industry-cards/agent-network-growth.webp',
} as const;
