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
    title: 'The product work that starts from zero each week.',
    lead: 'Shiba prepares launch notes, customer research, small code changes and renewal notes. A person reviews each one before it goes out.',
    painPoints: [
      { title: 'Facts live in many tools', description: 'Calls, support notes and plans sit in different places. Each week, someone puts them together again.' },
      { title: 'Each launch starts from zero', description: 'Messages, proof, owners and checks are written again, even when the steps are the same.' },
      { title: 'Renewal risk shows too late', description: 'You see the doubts of a customer when the renewal is already close.' },
    ],
    cards: [
      card(
        'Start the week with one product brief',
        'It puts your customer notes, plans and release list on one page. Risks and open decisions come first.',
        'briefing', 'Product employee · one-page brief',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/linear-icon.svg', 'Linear'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Turn customer calls into research',
        'It groups your call notes into themes, with exact quotes. Open questions stay marked, so you can check them.',
        'records', 'Research employee · notes with sources',
        trio(['/integration-logos/zoom.svg', 'Zoom'], ['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/gong.png', 'Gong']),
      ),
      card(
        'Prepare one small code change',
        'One clear issue becomes a branch, a change to read, and a list of checks. You decide on the merge.',
        'project', 'Engineering employee · patch to review',
        trio(['/integration-logos/github-icon.svg', 'GitHub'], ['/integration-logos/sentry-icon.svg', 'Sentry'], ['/integration-logos/linear-icon.svg', 'Linear']),
      ),
      card(
        'Draft the launch from your facts',
        'The message, a draft for each channel, and a checklist, all from your notes. It posts nothing.',
        'growth', 'Growth employee · draft, not published',
        trio(['/integration-logos/linkedin-icon.svg', 'LinkedIn'], ['/integration-logos/twitter.svg', 'X'], ['/integration-logos/customerio-icon.svg', 'Customer.io']),
      ),
      card(
        'See which support problems come back',
        'A weekly list of repeated problems, and the customers they touch. You choose what to do about each one.',
        'briefing', 'Operations employee · weekly list',
        trio(['/integration-logos/slack-icon.svg', 'Slack'], ['/integration-logos/hubspot.svg', 'HubSpot'], ['/integration-logos/google-gmail.svg', 'Gmail']),
      ),
      card(
        'Prepare the renewal talk',
        'Usage notes, invoices and open doubts go on one page for the account owner. Shiba does not contact the customer.',
        'finance', 'Revenue employee · handoff page',
        trio(['/integration-logos/salesforce.svg', 'Salesforce'], ['/integration-logos/stripe.svg', 'Stripe'], ['/integration-logos/googlesheets.svg', 'Google Sheets']),
      ),
    ],
  },
  agencies: {
    eyebrow: 'Client delivery system',
    title: 'Client work that repeats, without the rebuild.',
    lead: 'Use the same brief, report and plan for every client. Client logins, publishing, sending and payments stay human decisions.',
    painPoints: [
      { title: 'Every client report is rebuilt', description: 'Someone collects the numbers, notes and blockers by hand before the writing starts.' },
      { title: 'Facts sit in too many tools', description: 'Scope, dates, files and decisions are spread over chats, mail and project boards.' },
      { title: 'Invoices wait for proof', description: 'Hours and costs are collected after the work, when nobody remembers the details.' },
    ],
    cards: [
      card(
        'Open every account with the same brief',
        'Goals, limits, channels and dates from your notes, in one fixed order. What is missing gets a mark.',
        'briefing', 'Strategy employee · client context brief',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/google-drive.svg', 'Google Drive'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Prepare the weekly client report',
        'Your numbers and notes become a draft with wins, misses and blockers. Numbers with no source get a mark.',
        'records', 'Account employee · report draft',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/posthog-icon.svg', 'PostHog'], ['/integration-logos/hubspot.svg', 'HubSpot']),
      ),
      card(
        'Draft campaigns from the agreed brief',
        'Copy, angles and audience notes for each channel. It also lists questions for a legal check.',
        'growth', 'Marketing employee · drafts to review',
        trio(['/integration-logos/meta.svg', 'Meta'], ['/integration-logos/google-ads.svg', 'Google Ads'], ['/integration-logos/linkedin-icon.svg', 'LinkedIn']),
      ),
      card(
        'Turn a request into a delivery plan',
        'Steps, owners and dates from one client request. You see what is realistic before you promise it.',
        'project', 'Delivery employee · scoped plan',
        trio(['/integration-logos/asana-icon.svg', 'Asana'], ['/integration-logos/clickup.svg', 'ClickUp'], ['/integration-logos/linear-icon.svg', 'Linear']),
      ),
      card(
        'Prepare invoices and payment notes',
        'Agreed hours and costs become an invoice draft. You send it, and you collect the money.',
        'invoice', 'Finance employee · invoice draft',
        trio(['/integration-logos/stripe.svg', 'Stripe'], ['/integration-logos/quickbooks.svg', 'QuickBooks'], ['/integration-logos/paypal.svg', 'PayPal']),
      ),
      card(
        'Close a project with a clean handoff',
        'A checklist with files, open risks and the accounts to transfer. It lists names only, never passwords.',
        'records', 'Operations employee · handoff packet',
        trio(['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/confluence.svg', 'Confluence'], ['/integration-logos/googledocs.svg', 'Google Docs']),
      ),
    ],
  },
  startups: {
    eyebrow: 'Lean company leverage',
    title: 'The weekly work that a small team never finishes.',
    lead: 'Give one employee one clear job at a time. Setup, publishing and the last review stay with your team.',
    painPoints: [
      { title: 'The founder does everything', description: 'Inbox, investor updates, launches and research all compete with product work.' },
      { title: 'Customer words get lost', description: 'Interviews and feedback stay scattered, so plans depend on memory.' },
      { title: 'Small launches still cost time', description: 'Even a small launch needs proof, copy, checks, an owner and a way back.' },
    ],
    cards: [
      card(
        'Start with a founder brief',
        'Your mail, calendar and product notes on one short page. Urgent decisions come first, and the rest can wait.',
        'briefing', 'Operations employee · founder brief',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/google-calendar.svg', 'Google Calendar'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Prepare the investor update',
        'Numbers, finished work, customer quotes and open risks in one draft. You correct it before anything goes out.',
        'finance', 'Operations employee · investor update draft',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/baremetrics.svg', 'Baremetrics'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Turn launch notes into a checklist',
        'Copy, owners, checks and a way back, all from one launch note. It publishes and deploys nothing.',
        'growth', 'Growth employee · launch checklist',
        trio(['/integration-logos/github-icon.svg', 'GitHub'], ['/integration-logos/vercel.svg', 'Vercel'], ['/integration-logos/linkedin-icon.svg', 'LinkedIn']),
      ),
      card(
        'Make sense of customer interviews',
        'Your notes become a list of problems and doubts, with exact quotes. Read it before you change the plan.',
        'records', 'Research employee · interview notes',
        trio(['/integration-logos/zoom.svg', 'Zoom'], ['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/granola.png', 'Granola']),
      ),
      card(
        'Make one small code change',
        'One narrow issue becomes a branch, a change and a list of checks. It does not merge or release.',
        'project', 'Engineering employee · small patch',
        trio(['/integration-logos/github-icon.svg', 'GitHub'], ['/integration-logos/sentry-icon.svg', 'Sentry'], ['/integration-logos/vercel.svg', 'Vercel']),
      ),
      card(
        'Close the week with one page',
        'Finished work, blocked work, costs and customer news. It ends with the one decision to make next.',
        'briefing', 'Operations employee · weekly page',
        trio(['/integration-logos/linear-icon.svg', 'Linear'], ['/integration-logos/slack-icon.svg', 'Slack'], ['/integration-logos/googlesheets.svg', 'Google Sheets']),
      ),
    ],
  },
  'engineering-teams': {
    eyebrow: 'Repository workflow',
    title: 'Small code jobs that you can read and check.',
    lead: 'Give Shiba narrow work: a fix, a plan, a checklist or a docs draft. Review, merge, deploy and recovery stay with people.',
    painPoints: [
      { title: 'Small issues break deep work', description: 'Each small fix or broken test takes an engineer away from the hard problem.' },
      { title: 'Release facts are collected by hand', description: 'Changes, test results, risks and owners are spread over the team.' },
      { title: 'Incident facts come in pieces', description: 'Alerts, times and fixes need one timeline before the team can learn from them.' },
    ],
    cards: [
      card(
        'Move a clear issue toward a pull request',
        'It returns a branch, the change and the test output. It also says what it is not sure about.',
        'project', 'Coding employee · pull request draft',
        trio(['/integration-logos/github-icon.svg', 'GitHub'], ['/integration-logos/linear-icon.svg', 'Linear'], ['/integration-logos/sentry-icon.svg', 'Sentry']),
      ),
      card(
        'Look into a failing test',
        'The failing check, the likely change and the logs you gave, in one place. A small fix comes with it.',
        'records', 'Coding employee · test notes',
        trio(['/integration-logos/github-icon.svg', 'GitHub'], ['/integration-logos/sentry-icon.svg', 'Sentry'], ['/integration-logos/cloudflare-icon.svg', 'Cloudflare']),
      ),
      card(
        'Write the migration plan first',
        'Ordered steps, checks between them, and a way back. An owner approves the plan before anyone runs it.',
        'project', 'Engineering employee · migration plan',
        trio(['/integration-logos/github-icon.svg', 'GitHub'], ['/integration-logos/supabase.svg', 'Supabase'], ['/integration-logos/neon-icon.svg', 'Neon']),
      ),
      card(
        'Prepare the release checklist',
        'What is in the release, what was tested, and what is still a risk. A person decides to ship.',
        'briefing', 'Release employee · release checklist',
        trio(['/integration-logos/vercel.svg', 'Vercel'], ['/integration-logos/cloudflare-icon.svg', 'Cloudflare'], ['/integration-logos/github-icon.svg', 'GitHub']),
      ),
      card(
        'Put an incident on one timeline',
        'Alerts, times and fixes from the notes you give. Shiba changes nothing in production and tells no customer.',
        'records', 'Incident employee · timeline draft',
        trio(['/integration-logos/sentry-icon.svg', 'Sentry'], ['/integration-logos/slack-icon.svg', 'Slack'], ['/integration-logos/posthog-icon.svg', 'PostHog']),
      ),
      card(
        'Keep the docs next to the change',
        'A short docs change, a migration note or a checklist. You review it together with the code.',
        'briefing', 'Documentation employee · handoff draft',
        trio(['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/confluence.svg', 'Confluence'], ['/integration-logos/github-icon.svg', 'GitHub']),
      ),
    ],
  },
  'operations-teams': {
    eyebrow: 'Repeatable operations',
    title: 'The checklists that you write again and again.',
    lead: 'Shiba turns repeated work into runbooks, handoffs and weekly reviews. Each one stays a draft until its owner checks it.',
    painPoints: [
      { title: 'The process lives in one head', description: 'Repeated work depends on memory until someone writes it down.' },
      { title: 'Handoffs lose things', description: 'Open work, dates and owners are easy to miss when a job changes hands.' },
      { title: 'Supplier papers come too late', description: 'Contracts and receipts become urgent only when a payment or a renewal is due.' },
    ],
    cards: [
      card(
        'Turn process notes into a runbook',
        'Numbered steps, owners and who to call. Missing facts get a mark before the runbook becomes the rule.',
        'records', 'Operations employee · runbook draft',
        trio(['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/confluence.svg', 'Confluence'], ['/integration-logos/googledocs.svg', 'Google Docs']),
      ),
      card(
        'Prepare the handoff checklist',
        'Open work, owners, dates, and what the next person must check. The same list works every time.',
        'project', 'Operations employee · handoff checklist',
        trio(['/integration-logos/slack-icon.svg', 'Slack'], ['/integration-logos/asana-icon.svg', 'Asana'], ['/integration-logos/googlesheets.svg', 'Google Sheets']),
      ),
      card(
        'Collect supplier papers in one place',
        'Contracts, receipts and invoice status from your files, side by side. Payment and supplier mail stay with you.',
        'invoice', 'Finance employee · supplier papers',
        trio(['/integration-logos/google-drive.svg', 'Google Drive'], ['/integration-logos/quickbooks.svg', 'QuickBooks'], ['/integration-logos/xero.svg', 'Xero']),
      ),
      card(
        'Check that a launch is ready',
        'Owners, monitoring, a way back, and the approvals that are still missing. You decide to go or to wait.',
        'briefing', 'Operations employee · launch check',
        trio(['/integration-logos/github-icon.svg', 'GitHub'], ['/integration-logos/cloudflare-icon.svg', 'Cloudflare'], ['/integration-logos/sentry-icon.svg', 'Sentry']),
      ),
      card(
        'Draft the recovery steps',
        'Incident notes become a draft with clear steps. Facts and guesses are in separate lists.',
        'records', 'Operations employee · recovery draft',
        trio(['/integration-logos/slack-icon.svg', 'Slack'], ['/integration-logos/sentry-icon.svg', 'Sentry'], ['/integration-logos/googledocs.svg', 'Google Docs']),
      ),
      card(
        'Review the numbers each week',
        'Repeated work, exceptions and service numbers on one page. It ends with the next decision.',
        'finance', 'Operations employee · weekly numbers',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/airtable.svg', 'Airtable'], ['/integration-logos/posthog-icon.svg', 'PostHog']),
      ),
    ],
  },
  'solo-founders': {
    eyebrow: 'One-person company',
    title: 'The help of a small team, with you in charge.',
    lead: 'Shiba prepares briefs, research, drafts and small fixes. Setup, review and the final decision stay with you.',
    painPoints: [
      { title: 'Sales stop when you deliver', description: 'Drafts and follow-ups wait when client or product work gets busy.' },
      { title: 'Feedback piles up', description: 'Messages and interviews come in faster than one person can read them.' },
      { title: 'Receipts wait until the deadline', description: 'Invoices and tax papers are easy to leave until the accountant asks.' },
    ],
    cards: [
      card(
        'See the company on one page',
        'A morning page from your mail, calendar and notes. It says what needs you now, and what can wait.',
        'briefing', 'Operations employee · morning brief',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/google-calendar.svg', 'Google Calendar'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Turn feedback into a clear list',
        'Messages and interviews become problems, requests and exact quotes. What is still not clear gets a mark.',
        'records', 'Research employee · feedback notes',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/zoom.svg', 'Zoom'], ['/integration-logos/googledocs.svg', 'Google Docs']),
      ),
      card(
        'Prepare a launch before you publish',
        'The message, the copy, the proof and a checklist. You post, send and deploy it yourself.',
        'growth', 'Growth employee · launch draft',
        trio(['/integration-logos/linkedin-icon.svg', 'LinkedIn'], ['/integration-logos/twitter.svg', 'X'], ['/integration-logos/vercel.svg', 'Vercel']),
      ),
      card(
        'Get one small fix ready',
        'One product issue becomes a branch and a short list of checks. You read it, then you merge it.',
        'project', 'Engineering employee · small patch',
        trio(['/integration-logos/github-icon.svg', 'GitHub'], ['/integration-logos/sentry-icon.svg', 'Sentry'], ['/integration-logos/vercel.svg', 'Vercel']),
      ),
      card(
        'Keep receipts and invoices in order',
        'One packet of invoices, receipts and notes for your accountant. You file and pay yourself.',
        'finance', 'Finance employee · papers in order',
        trio(['/integration-logos/stripe.svg', 'Stripe'], ['/integration-logos/quickbooks.svg', 'QuickBooks'], ['/integration-logos/google-drive.svg', 'Google Drive']),
      ),
      card(
        'End the week with one decision',
        'Finished work, customer news, costs and sales on one page. It names the decision that helps most.',
        'briefing', 'Operations employee · weekly review',
        trio(['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/linear-icon.svg', 'Linear']),
      ),
    ],
  },
  freelancers: {
    eyebrow: 'First hires',
    title: 'The office work around your client work.',
    lead: 'Start with one small job, such as a plan, an invoice draft or a follow-up. You review it, then you send it.',
    painPoints: [
      { title: 'New work waits for a quiet week', description: 'You look for clients least when you are busy. Then the project ends.' },
      { title: 'Late invoices stay late', description: 'The facts are there, but the reminder waits for a quiet day.' },
      { title: 'Every message looks urgent', description: 'Only a few need you, but you must read them all to find out.' },
    ],
    cards: [
      card(
        'Start the day with a client page',
        'Mail, calendar and client notes on one short page. It marks what needs you today.',
        'briefing', 'Operations employee · daily brief',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/google-calendar.svg', 'Google Calendar'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Keep new work coming in',
        'A short list of people to contact, with a draft for each. Nothing goes out before you read it.',
        'growth', 'Growth employee · drafts to review',
        trio(['/integration-logos/linkedin-icon.svg', 'LinkedIn'], ['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/googlesheets.svg', 'Google Sheets']),
      ),
      card(
        'Turn a client thread into a plan',
        'Owners, dates, risks and a weekly update from one long thread. You agree it with the client.',
        'project', 'Operations employee · client delivery plan',
        trio(['/integration-logos/slack-icon.svg', 'Slack'], ['/integration-logos/discord-icon.svg', 'Discord'], ['/integration-logos/linear-icon.svg', 'Linear']),
      ),
      card(
        'Draft invoices from agreed work',
        'Agreed hours and quotes become an invoice draft. You send it, and you collect the payment.',
        'invoice', 'Finance employee · draft, not sent',
        trio(['/integration-logos/stripe.svg', 'Stripe'], ['/integration-logos/quickbooks.svg', 'QuickBooks'], ['/integration-logos/googlesheets.svg', 'Google Sheets']),
      ),
      card(
        'List what clients still owe you',
        'Late invoices from your export, with a polite reminder for each. You choose when to send it.',
        'finance', 'Finance employee · reminders to review',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/stripe.svg', 'Stripe'], ['/integration-logos/quickbooks.svg', 'QuickBooks']),
      ),
      card(
        'Collect papers for your accountant',
        'Receipts, books and cost notes in one packet. It is not tax advice.',
        'records', 'Finance employee · papers for tax',
        trio(['/integration-logos/google-drive.svg', 'Google Drive'], ['/integration-logos/quickbooks.svg', 'QuickBooks'], ['/integration-logos/googlesheets.svg', 'Google Sheets']),
      ),
    ],
  },
  'e-commerce': {
    eyebrow: 'Store operations',
    title: 'Listings and replies that start from your facts.',
    lead: 'Shiba drafts product copy, checks your export and prepares replies. Your team reviews each draft, and changes the store itself.',
    painPoints: [
      { title: 'Listings go out of date', description: 'Sizes, photos and prices change in several places, and the page falls behind.' },
      { title: 'The same questions come every day', description: 'Delivery, returns and sizes get a new reply each time.' },
      { title: 'Stock problems show too late', description: 'You see an empty shelf after a sale fails, not in the weekly check.' },
    ],
    cards: [
      card(
        'Draft product copy from a spec sheet',
        'It uses your brand notes, and lists each fact beside the text. Someone checks the facts before it goes live.',
        'records', 'Merchandising employee · listing draft',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/shopify.svg', 'Shopify'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Check a product export for gaps',
        'Missing sizes, photos and image descriptions, or two prices for one item. The largest groups come first.',
        'records', 'Operations employee · catalog audit',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/shopify.svg', 'Shopify'], ['/integration-logos/airtable.svg', 'Airtable']),
      ),
      card(
        'Draft a reply for each kind of question',
        'Delivery, returns and sizes, from your written policies. A person edits and sends each reply.',
        'briefing', 'Support employee · reply drafts',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/slack-icon.svg', 'Slack'], ['/integration-logos/hubspot.svg', 'HubSpot']),
      ),
      card(
        'Sum up stock and sales each week',
        'Fast items, slow items, and what may run out. You make the decision to buy.',
        'finance', 'Operations employee · stock note',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/shopify.svg', 'Shopify'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Plan a seasonal campaign',
        'A brief from your offer, products and dates, with a checklist for each channel. A marketer approves it first.',
        'growth', 'Marketing employee · seasonal brief',
        trio(['/integration-logos/klaviyo.png', 'Klaviyo'], ['/integration-logos/instagram-icon.svg', 'Instagram'], ['/integration-logos/meta.svg', 'Meta']),
      ),
      card(
        'Look at returns once a month',
        'The reasons in groups, with the products they touch. You decide on each refund.',
        'records', 'Operations employee · returns review',
        trio(['/integration-logos/shopify.svg', 'Shopify'], ['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
    ],
  },
  'real-estate': {
    eyebrow: 'Listings and leads',
    title: 'The writing between two showings.',
    lead: 'Shiba drafts listings, follow-ups and area notes for the agent to review. Offers, contracts and client messages stay with licensed people.',
    painPoints: [
      { title: 'Listing copy comes at the last minute', description: 'Seller facts become sales copy on the day that the listing goes live.' },
      { title: 'Tour comments get lost', description: 'What buyers said stays in voice notes and texts, so the follow-up comes late.' },
      { title: 'Area questions take hours', description: 'Schools, trains and new buildings are looked up again for each client.' },
    ],
    cards: [
      card(
        'Draft a listing from the facts',
        'Each claim points to the note it came from. The agent checks them before the listing goes live.',
        'records', 'Listing employee · description draft',
        trio(['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Sum up what buyers said on a tour',
        'What each buyer liked, did not like, and asked about. It is ready for the agent to use.',
        'briefing', 'Client employee · tour summary',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/google-calendar.svg', 'Google Calendar'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Draft a follow-up for each buyer',
        'It uses the tour notes and the listing facts. Questions that only the agent can answer get a mark.',
        'briefing', 'Client employee · follow-up drafts',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/google-calendar.svg', 'Google Calendar'], ['/integration-logos/googledocs.svg', 'Google Docs']),
      ),
      card(
        'Collect notes about the area',
        'Schools, transport and new buildings, from sources that you give. Each fact has its source and date.',
        'records', 'Research employee · area notes',
        trio(['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Sum up the week on one page',
        'Listings, showings and open offers from your notes. Each agent sees their next steps.',
        'finance', 'Operations employee · pipeline recap',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/google-calendar.svg', 'Google Calendar'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Prepare the listing checklist',
        'Photos, papers and marketing steps, with owners and dates. Legal papers stay with the licensed agent.',
        'project', 'Operations employee · launch checklist',
        trio(['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/google-drive.svg', 'Google Drive'], ['/integration-logos/googledocs.svg', 'Google Docs']),
      ),
    ],
  },
  'consulting-coaching': {
    eyebrow: 'Advisory practice',
    title: 'The writing after each session.',
    lead: 'Shiba drafts briefs, recaps and outlines for you to review. Advice, fees, contracts and messages to clients stay with you.',
    painPoints: [
      { title: 'First notes sit in many places', description: 'Forms, mails and call notes are apart, so you read everything again before you start.' },
      { title: 'Recaps come late', description: 'You write the summary hours later, and the client loses the thread.' },
      { title: 'Proposals start from zero', description: 'Scope, work and dates are written again for each new client.' },
    ],
    cards: [
      card(
        'Put the first notes on one page',
        'The form, the first call and the goals of the client. Open questions get a mark for you.',
        'briefing', 'Practice employee · intake brief',
        trio(['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Draft a recap after a session',
        'Agreed actions, owners and quotes from a transcript or your notes. You correct it before the client sees it.',
        'records', 'Practice employee · session recap',
        trio(['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/google-calendar.svg', 'Google Calendar'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Outline a proposal from your notes',
        'Goals, work and dates in your usual order. Fees and terms stay empty for you.',
        'project', 'Practice employee · proposal outline',
        trio(['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/googlesheets.svg', 'Google Sheets']),
      ),
      card(
        'Keep a list of promises',
        'What each client agreed to, the dates, and what waits on them. It comes from notes that you give.',
        'finance', 'Practice employee · list of promises',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Prepare a monthly review',
        'Progress on the goals of the client, with proof from your session notes. Open risks are at the end.',
        'briefing', 'Practice employee · monthly review',
        trio(['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/google-calendar.svg', 'Google Calendar']),
      ),
      card(
        'Draft a reading list',
        'Reading and exercises from sources that you approve. Each item has its source, so you can check it.',
        'records', 'Practice employee · reading list',
        trio(['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/google-drive.svg', 'Google Drive']),
      ),
    ],
  },
  'accounting-finance': {
    eyebrow: 'Close and evidence',
    title: 'The month-end packet, without the search.',
    lead: 'Shiba puts exports in order, lists open items and drafts notes. A qualified accountant reviews every figure and makes the final decision.',
    painPoints: [
      { title: 'Month-end starts with a search', description: 'Bank, ledger and invoice files come in different formats. The first days go to finding them.' },
      { title: 'Small differences stay open', description: 'Nobody keeps one clear list of what does not match.' },
      { title: 'Notes on changes come late', description: 'Why a number moved is written in a rush, after someone asks.' },
    ],
    cards: [
      card(
        'Build the month-end checklist',
        'Your own steps become a list with dates, owners and sign-off points. The controller confirms it.',
        'project', 'Finance employee · close checklist',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/google-calendar.svg', 'Google Calendar']),
      ),
      card(
        'Compare the bank and the ledger',
        'Your exports, sorted by account and period. Each item that does not match has its source line.',
        'records', 'Finance employee · bank and ledger',
        trio(['/integration-logos/quickbooks.svg', 'QuickBooks'], ['/integration-logos/xero.svg', 'Xero'], ['/integration-logos/googlesheets.svg', 'Google Sheets']),
      ),
      card(
        'Find missing papers and double lines',
        'Lines with no receipt, doubles, and dates outside the period. An accountant looks into each one.',
        'finance', 'Finance employee · items to check',
        trio(['/integration-logos/xero.svg', 'Xero'], ['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/google-drive.svg', 'Google Drive']),
      ),
      card(
        'Draft notes on what changed',
        'The main changes between two reports, with the figures it used. Guesses get a mark for the budget owner.',
        'finance', 'Finance employee · notes on changes',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/quickbooks.svg', 'QuickBooks']),
      ),
      card(
        'List open items for the controller',
        'Each item, its owner, and the decision that it needs. Read it before the books are final.',
        'briefing', 'Finance employee · open items',
        trio(['/integration-logos/slack-icon.svg', 'Slack'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/googlesheets.svg', 'Google Sheets']),
      ),
      card(
        'Keep an index of your papers',
        'Your files, listed by control and by period. It helps you find a file, and it proves nothing by itself.',
        'records', 'Finance employee · index of papers',
        trio(['/integration-logos/google-drive.svg', 'Google Drive'], ['/integration-logos/dropbox.svg', 'Dropbox'], ['/integration-logos/googledocs.svg', 'Google Docs']),
      ),
    ],
  },
  'marketing-teams': {
    eyebrow: 'Demand engine',
    title: 'The campaign work that you rebuild each time.',
    lead: 'Shiba prepares briefs, calendars, drafts and reports from your goals and data. People review the copy, the budget and every send.',
    painPoints: [
      { title: 'Every brief looks different', description: 'The audience, the message or the goal is often missing.' },
      { title: 'Reports are copied by hand', description: 'Numbers move from ad accounts to slides by hand. Errors show up after the meeting.' },
      { title: 'The content plan loses the goal', description: 'The calendar fills with ideas that do not fit the quarter.' },
    ],
    cards: [
      card(
        'Draft a campaign brief from the goal',
        'The message, the offer, the channels, and how you will judge it. A marketer approves the brief.',
        'briefing', 'Marketing employee · campaign brief',
        trio(['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Plan a content calendar',
        'Your themes and dates become a weekly plan with formats and owners. The marketing lead picks the final mix.',
        'project', 'Marketing employee · content calendar',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/google-calendar.svg', 'Google Calendar']),
      ),
      card(
        'Adapt one message for each channel',
        'It keeps to your length and tone notes for each place. It publishes none of the drafts.',
        'growth', 'Marketing employee · channel drafts',
        trio(['/integration-logos/linkedin-icon.svg', 'LinkedIn'], ['/integration-logos/twitter.svg', 'X'], ['/integration-logos/instagram-icon.svg', 'Instagram']),
      ),
      card(
        'Sum up an export of results',
        'A short report of what moved. Each number names the file it came from, so you can check it.',
        'finance', 'Marketing employee · performance summary',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/meta.svg', 'Meta'], ['/integration-logos/google-ads.svg', 'Google Ads']),
      ),
      card(
        'Check ad copy against your rules',
        'It reads the drafts beside your brand notes, and lists lines to look at. A person gives the final yes.',
        'records', 'Marketing employee · copy review',
        trio(['/integration-logos/google-ads.svg', 'Google Ads'], ['/integration-logos/meta.svg', 'Meta'], ['/integration-logos/googledocs.svg', 'Google Docs']),
      ),
      card(
        'Keep a log of your tests',
        'The idea, the setup, the result and the next step for each test. It also says what is not proven.',
        'records', 'Marketing employee · experiment log',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/google-drive.svg', 'Google Drive']),
      ),
    ],
  },
  'sales-teams': {
    eyebrow: 'Revenue workflow',
    title: 'The preparation before each sales call.',
    lead: 'Shiba prepares account notes, call briefs and follow-up drafts for the rep to review. Sending, records and prices stay with the rep. The sales role is a preview.',
    painPoints: [
      { title: 'Reps start calls cold', description: 'The history sits in mails, notes and old proposals. Finding it takes the morning.' },
      { title: 'Follow-ups wait for the weekend', description: 'The draft comes late, when the details are gone.' },
      { title: 'Deal reviews depend on memory', description: 'People report from memory, not from a current list.' },
    ],
    cards: [
      card(
        'Sum up an account from your notes',
        'The history, the people and the open doubts. Each point names the note or export it came from.',
        'records', 'Sales employee · account research',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/hubspot.svg', 'HubSpot'], ['/integration-logos/googledocs.svg', 'Google Docs']),
      ),
      card(
        'Prepare a call on one page',
        'Goals for the call, questions to ask, and doubts to expect. The rep changes it before the meeting.',
        'briefing', 'Sales employee · call brief',
        trio(['/integration-logos/google-calendar.svg', 'Google Calendar'], ['/integration-logos/hubspot.svg', 'HubSpot'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Draft the mail after a call',
        'The agreed steps and the open questions, from your call notes. The rep edits every promise before it goes out.',
        'growth', 'Sales employee · follow-up draft',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/slack-icon.svg', 'Slack'], ['/integration-logos/googledocs.svg', 'Google Docs']),
      ),
      card(
        'Sum up the pipeline from an export',
        'Stage, age and next step for each deal. Deals that stand still get a mark for the sales lead.',
        'finance', 'Sales employee · pipeline recap',
        trio(['/integration-logos/salesforce.svg', 'Salesforce'], ['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/hubspot.svg', 'HubSpot']),
      ),
      card(
        'Hand over a renewal',
        'Usage notes, old doubts and the people to know. The account owner reads it before any contact.',
        'project', 'Sales employee · renewal page',
        trio(['/integration-logos/salesforce.svg', 'Salesforce'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Look at lost deals',
        'The reasons in your notes and exports, apart from the guesses. The sales lead confirms them.',
        'records', 'Sales employee · lost-deal review',
        trio(['/integration-logos/hubspot.svg', 'HubSpot'], ['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/googledocs.svg', 'Google Docs']),
      ),
    ],
  },
  'creators-media': {
    eyebrow: 'Audience and publishing',
    title: 'The work after the recording stops.',
    lead: 'Shiba prepares research, outlines, captions and checklists from your own material. You review the facts, the tone and the rights. Then you publish.',
    painPoints: [
      { title: 'Research takes longer than the recording', description: 'Reading, source checks and guest notes start from zero for each episode.' },
      { title: 'Nobody has time to use it twice', description: 'Long recordings rarely become clips, captions or newsletter parts.' },
      { title: 'Rights and links get missed', description: 'Music, images and sponsor links are checked at the last minute.' },
    ],
    cards: [
      card(
        'Build a research brief',
        'Notes on a topic or a guest, from sources that you give. Each source is listed, so you can check the facts.',
        'records', 'Research employee · source brief',
        trio(['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/google-drive.svg', 'Google Drive']),
      ),
      card(
        'Outline an episode from the transcript',
        'Parts, times and quotes in order. The angle and the ending stay with the host.',
        'briefing', 'Editorial employee · episode outline',
        trio(['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Draft captions in your voice',
        'Several choices from one post and your style notes. The editor picks one and edits it.',
        'growth', 'Social employee · caption options',
        trio(['/integration-logos/instagram-icon.svg', 'Instagram'], ['/integration-logos/youtube-icon.svg', 'YouTube'], ['/integration-logos/twitter.svg', 'X']),
      ),
      card(
        'Find clips in a long recording',
        'Good moments, newsletter parts and quotes from the transcript, each with its time. The editor decides what to make.',
        'records', 'Editorial employee · list of clips',
        trio(['/integration-logos/youtube-icon.svg', 'YouTube'], ['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Prepare a publishing checklist',
        'Links, sponsor text, guest permission, and music or image rights. You confirm each line.',
        'project', 'Editorial employee · publishing checklist',
        trio(['/integration-logos/google-drive.svg', 'Google Drive'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/google-calendar.svg', 'Google Calendar']),
      ),
      card(
        'Group audience questions each week',
        'Comments become common questions and topic ideas. The original words stay beside them.',
        'briefing', 'Community employee · common questions',
        trio(['/integration-logos/youtube-icon.svg', 'YouTube'], ['/integration-logos/instagram-icon.svg', 'Instagram'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
    ],
  },
  'legal-compliance': {
    eyebrow: 'Governance support',
    title: 'The reading and the lists around legal work.',
    lead: 'Shiba sums up documents, keeps checklists and drafts review logs. Legal decisions, signatures and filings stay with qualified people.',
    painPoints: [
      { title: 'Contracts wait in line', description: 'Simple agreements wait behind hard ones. Reviewers read the same standard terms again.' },
      { title: 'Checklists get old', description: 'Owners, dates and proof sit in sheets that nobody updates.' },
      { title: 'Review records are rebuilt later', description: 'Who read what, and when, is put together after an audit request.' },
    ],
    cards: [
      card(
        'Sum up a document for a lawyer',
        'Clause by clause, with a mark on the terms that a lawyer must read. It does not say if they are valid.',
        'records', 'Legal employee · clause summary',
        trio(['/integration-logos/google-drive.svg', 'Google Drive'], ['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Compare a draft with your standard terms',
        'Both versions of each changed line, side by side. A lawyer decides what to accept.',
        'records', 'Legal employee · two versions',
        trio(['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/google-drive.svg', 'Google Drive'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Keep a list of duties',
        'Each duty with its owner, its date and the place of the proof. Late ones get a mark.',
        'project', 'Compliance employee · list of duties',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Draft a review log entry',
        'What was read, which version, by whom, and what is open. The reviewer checks it and signs it.',
        'briefing', 'Compliance employee · review log',
        trio(['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/google-drive.svg', 'Google Drive']),
      ),
      card(
        'Prepare for an audit request',
        'Your files, matched to each request from the auditor. You see what is ready and what is missing.',
        'records', 'Compliance employee · audit index',
        trio(['/integration-logos/google-drive.svg', 'Google Drive'], ['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/dropbox.svg', 'Dropbox']),
      ),
      card(
        'Explain a policy change to staff',
        'A plain summary of the approved text. Someone in legal reads it before staff do.',
        'briefing', 'Compliance employee · policy summary',
        trio(['/integration-logos/slack-icon.svg', 'Slack'], ['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/googledocs.svg', 'Google Docs']),
      ),
    ],
  },
  'recruiting-hr': {
    eyebrow: 'People operations',
    title: 'The preparation before you hire.',
    lead: 'Shiba drafts job briefs, interview guides and checklists for HR to review. People make every decision about a candidate. Shiba does not score or rank anyone.',
    painPoints: [
      { title: 'Job texts drift', description: 'Each new post starts from an old one, and the tasks no longer match.' },
      { title: 'Each interviewer asks other questions', description: 'Then it is hard to compare the answers in a fair way.' },
      { title: 'The first week depends on one person', description: 'Access, equipment and training wait, because the list is in one head.' },
    ],
    cards: [
      card(
        'Draft a job brief from the agreed role',
        'It uses the role and tasks that you approved. The hiring manager confirms them before anything is posted.',
        'briefing', 'HR employee · job brief draft',
        trio(['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/google-drive.svg', 'Google Drive']),
      ),
      card(
        'Write one interview guide',
        'The same questions for each candidate, and what a full answer covers. People hold the interview and judge it.',
        'records', 'HR employee · interview guide',
        trio(['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Build a checklist for the first 30 days',
        'Tasks, owners and dates from your own steps. HR confirms it before the start date.',
        'project', 'HR employee · onboarding checklist',
        trio(['/integration-logos/google-calendar.svg', 'Google Calendar'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/googlesheets.svg', 'Google Sheets']),
      ),
      card(
        'Explain a policy in plain words',
        'A short summary from the approved text. HR checks the local rules before anyone shares it.',
        'briefing', 'HR employee · policy explainer',
        trio(['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Put training on one page',
        'Dates and owners from your notes, in one schedule. Managers share it after HR says yes.',
        'finance', 'HR employee · training schedule',
        trio(['/integration-logos/google-calendar.svg', 'Google Calendar'], ['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Look back at a hiring round',
        'Numbers and comments from finished rounds, as themes and fixes. It scores no candidate.',
        'records', 'HR employee · look back',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
    ],
  },
  hospitality: {
    eyebrow: 'Guest and events',
    title: 'The messages that staff answer all day.',
    lead: 'Shiba drafts replies, event briefs and supplier lists for staff to review. Bookings, payments, refunds and guest messages stay with your staff.',
    painPoints: [
      { title: 'Questions come from everywhere', description: 'Mail, web forms and messages ask the same things, and each reply is written again.' },
      { title: 'Event details come in pieces', description: 'The team asks for the same facts again before it can plan.' },
      { title: 'Supplier changes surprise the team', description: 'Times, menus and contacts change faster than the list.' },
    ],
    cards: [
      card(
        'Draft replies to common questions',
        'Two or three choices on rooms, rules or parking, from facts that you give. Staff pick one and edit it.',
        'growth', 'Guest employee · reply options',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/hubspot.svg', 'HubSpot'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Put an event request on one page',
        'Guests, date, room and food notes. Missing facts get a mark for the events manager.',
        'briefing', 'Events employee · event brief',
        trio(['/integration-logos/google-calendar.svg', 'Google Calendar'], ['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/googlesheets.svg', 'Google Sheets']),
      ),
      card(
        'Build a supplier list for the week',
        'Deliveries, contacts and last order times from your notes. Changes since last week stand out.',
        'project', 'Operations employee · supplier checklist',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'See what guests say most',
        'Comments in groups, with real examples. A manager sees what comes back, and does not read every comment.',
        'records', 'Guest employee · guest comments',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Prepare the note for the next shift',
        'Open requests, arrivals and repairs from your notes. The next manager confirms it.',
        'briefing', 'Operations employee · handover note',
        trio(['/integration-logos/slack-icon.svg', 'Slack'], ['/integration-logos/google-calendar.svg', 'Google Calendar'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Write the weekly report',
        'Rooms, events and suppliers, from the numbers you give. The general manager checks each figure.',
        'finance', 'Operations employee · weekly report',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/google-calendar.svg', 'Google Calendar']),
      ),
    ],
  },
  'local-business': {
    eyebrow: 'Owner-run business',
    title: 'The office work that you keep putting off.',
    lead: 'Shiba drafts replies, posts, follow-ups and checklists for the owner to review. Posting, prices and customer messages stay with the owner.',
    painPoints: [
      { title: 'Reviews get no answer', description: 'They come in on busy days, and the reply is late or never comes.' },
      { title: 'Quotes go quiet', description: 'You remember the follow-up only when you have time for it.' },
      { title: 'Local posts are rare', description: 'New services and seasonal work go unseen, because writing takes time.' },
    ],
    cards: [
      card(
        'Draft replies to reviews',
        'A thank-you in your own tone for each review. A review with a problem gets a mark for you.',
        'growth', 'Customer employee · review replies',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/google-calendar.svg', 'Google Calendar'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
      card(
        'Write a local post from a job note',
        'A short draft and a caption from a finished job or a seasonal offer. You decide if it goes up.',
        'growth', 'Marketing employee · local post',
        trio(['/integration-logos/instagram-icon.svg', 'Instagram'], ['/integration-logos/linkedin-icon.svg', 'LinkedIn'], ['/integration-logos/googledocs.svg', 'Google Docs']),
      ),
      card(
        'Follow up on open quotes',
        'Every quote with no answer, with its date and a polite draft. You read each one before you send it.',
        'finance', 'Operations employee · quote follow-ups',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/notion-icon.svg', 'Notion']),
      ),
      card(
        'Keep your service checklists fresh',
        'Materials, steps and safety points for one kind of job. You confirm the new version.',
        'project', 'Operations employee · service checklist',
        trio(['/integration-logos/notion-icon.svg', 'Notion'], ['/integration-logos/googledocs.svg', 'Google Docs'], ['/integration-logos/google-drive.svg', 'Google Drive']),
      ),
      card(
        'Sum up the past week',
        'Finished jobs, open jobs and customer comments on one page. Use it to plan the next week.',
        'briefing', 'Operations employee · weekly summary',
        trio(['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/slack-icon.svg', 'Slack'], ['/integration-logos/google-calendar.svg', 'Google Calendar']),
      ),
      card(
        'Remind past customers each season',
        'One message for a seasonal service, from your customer list. You send it from your own tools.',
        'growth', 'Customer employee · seasonal reminder',
        trio(['/integration-logos/google-gmail.svg', 'Gmail'], ['/integration-logos/googlesheets.svg', 'Google Sheets'], ['/integration-logos/slack-icon.svg', 'Slack']),
      ),
    ],
  },
};
