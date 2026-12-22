import type { Coat } from '../lib/crew';
import type { FilmSpec } from '../lib/film';

export type UseGroup = 'win' | 'serve' | 'run';
export type UseApp = keyof typeof USE_APPS;

export interface UseCase {
	/** The address is /use-cases/<slug>/. */
	slug: string;
	/** 'early' until the job passes its live test with a customer. The pages read this field. */
	stage: 'early' | 'live';
	group: UseGroup;
	coat: Coat;
	name: string;
	/** One line for the cards. */
	card: string;
	title: string;
	lead: string;
	seoTitle: string;
	seoDescription: string;
	/** A made-up job. 'data' plays the shared film about a table. */
	film: 'data' | FilmSpec;
	give: string;
	get: string;
	/** What waits for a yes. */
	before: string;
	does: { title: string; text: string }[];
	/** Example asks that a visitor can copy. */
	asks: string[];
	/** Limits of the code today. Check them against the code before you change `stage`. */
	limits: string[];
	apps: UseApp[];
}

export const USE_GROUPS: { id: UseGroup; name: string }[] = [
	{ id: 'win', name: 'Win customers' },
	{ id: 'serve', name: 'Look after customers' },
	{ id: 'run', name: 'Run the company' },
];

/** The key is the slug of the app page, /connectors/<slug>/. An empty logo shows the first letter. */
export const USE_APPS = {
	gmail: { name: 'Gmail', logo: 'google-gmail.svg' },
	'google-calendar': { name: 'Google Calendar', logo: 'google-calendar.svg' },
	'google-drive': { name: 'Google Drive', logo: 'google-drive.svg' },
	notion: { name: 'Notion', logo: 'notion-icon.svg' },
	hubspot: { name: 'HubSpot', logo: 'hubspot.svg' },
	stripe: { name: 'Stripe', logo: 'stripe.svg' },
	'google-ads': { name: 'Google Ads', logo: 'google-ads.svg' },
	'meta-ads': { name: 'Meta Ads', logo: 'meta.svg' },
	slack: { name: 'Slack', logo: 'slack-icon.svg' },
	email: { name: 'Shiba mailbox', logo: '' },
	'google-sheets': { name: 'Google Sheets', logo: 'googlesheets.svg' },
	linkedin: { name: 'LinkedIn', logo: 'linkedin-icon.svg' },
	webflow: { name: 'Webflow', logo: 'webflow.svg' },
	salesforce: { name: 'Salesforce', logo: 'salesforce.svg' },
	pipedrive: { name: 'Pipedrive', logo: 'pipedrive.svg' },
	shopify: { name: 'Shopify', logo: 'shopify.svg' },
	quickbooks: { name: 'QuickBooks', logo: 'quickbooks.svg' },
	xero: { name: 'Xero', logo: 'xero.svg' },
} as const;

// Web search is a tool of the main chat (chat-agent-tools.ts), and needs a key. Employees do not have it.
const NO_SEARCH = 'For this job, web search works only in the main Shiba chat, after setup.';

export const USE_CASES: UseCase[] = [
	{
		slug: 'call-follow-up',
		stage: 'early',
		group: 'win',
		coat: 'sales',
		name: 'Call follow-up',
		card: 'Turn a call into a recap, a list of promises and an email draft.',
		title: 'Every promise from the call, written down.',
		lead: 'Paste the transcript. Shiba writes the recap, lists who promised what, and drafts the email.',
		seoTitle: 'Call follow-up: recap, promises and email draft | Shiba',
		seoDescription:
			'Paste a call transcript. Get a recap and a list of who promised what. The email stays a draft until you send it. In early access.',
		film: {
			kind: 'job',
			coat: 'sales',
			name: 'Sales',
			ask: 'Turn this call into a recap and an email draft.',
			title: 'Call follow-up',
			plan: ['Read the transcript', 'List every promise', 'Draft one email'],
			file: 'call-recap.docx',
			head: 'Three promises, one open question',
			flag: 'Send the samples by Tuesday.',
			why: 'Who does this?',
		},
		give: 'A call transcript',
		get: 'A recap, a list and an email draft',
		before: 'Before any email goes out',
		does: [
			{
				title: 'It finds the promises.',
				text: 'Each one gets a name and a date, or a question mark.',
			},
			{ title: 'It shows the line.', text: 'Ask for the exact words, then check them yourself.' },
			{ title: 'It drafts the email.', text: 'Short, with the next steps. It stays a draft.' },
		],
		asks: [
			'Write the recap for this call, and list what I promised.',
			'What did the client worry about? Quote the lines.',
			'Draft a follow-up email with the next two steps.',
		],
		limits: [
			'You paste the transcript. It does not join or record a call.',
			'This job has no screen of its own. You ask in the chat.',
			'It does not save the draft in your mailbox. You copy it.',
		],
		apps: ['gmail', 'google-calendar'],
	},
	{
		slug: 'content',
		stage: 'early',
		group: 'win',
		coat: 'marketing',
		name: 'Content',
		card: 'One brief becomes a post, an article and a newsletter draft.',
		title: 'One brief. A week of drafts.',
		lead: 'Give Shiba a brief and two pieces that you like. It writes drafts in the same tone.',
		seoTitle: 'Content drafts from one brief, in your own tone | Shiba',
		seoDescription:
			'One brief becomes a post, an article and a newsletter draft. Shiba marks claims with no proof, and never posts for you. In early access.',
		film: {
			kind: 'job',
			coat: 'marketing',
			name: 'Marketing',
			ask: 'Write a post and a newsletter from this brief.',
			title: 'Launch drafts',
			plan: [
				'Read the brief and two old posts',
				'Write one post, one newsletter',
				'Mark claims with no proof',
			],
			file: 'launch-drafts.docx',
			head: 'The shirt that gets better with age',
			flag: 'Our customers keep it for ten years.',
			why: 'No proof for this',
		},
		give: 'A brief and two old pieces',
		get: 'Drafts in one document',
		before: 'Before it starts. It never posts for you',
		does: [
			{
				title: 'It reads your examples.',
				text: 'The tone comes from pieces that you wrote before.',
			},
			{
				title: 'It writes for each place.',
				text: 'The post is short. The newsletter tells the story.',
			},
			{ title: 'It marks weak claims.', text: 'A line with no proof gets a mark, not a guess.' },
		],
		asks: [
			'Write three posts from this product note.',
			'Turn this article into a newsletter of 150 words.',
			'Rewrite this page in plain words.',
		],
		limits: [
			'It writes drafts only. You post each one.',
			'For LinkedIn, you copy the draft and post it yourself.',
			'It does not keep your style. Add your examples each time.',
		],
		apps: ['google-drive', 'notion', 'linkedin'],
	},
	{
		slug: 'ads',
		stage: 'early',
		group: 'win',
		coat: 'marketing',
		name: 'Ad reports',
		card: 'See what changed in your ads, and where to look first.',
		title: 'What your ads did, on one page.',
		lead: 'Upload an export. Shiba shows what changed, what it cost, and what to look at first.',
		seoTitle: 'Ad reports: what changed and what it cost | Shiba',
		seoDescription:
			'Upload an export from your ad account. Get one page with what changed, what it cost and what to check. It changes no budget. In early access.',
		film: {
			kind: 'job',
			coat: 'marketing',
			name: 'Marketing',
			ask: 'What changed in our ads this week?',
			title: 'Weekly ad report',
			plan: ['Read both exports', 'Compare cost and orders', 'List three things to check'],
			file: 'ads-this-week.docx',
			head: 'Two campaigns moved',
			flag: 'Search brought half of the orders.',
			why: 'Two sources differ',
		},
		give: 'An export from your ad account',
		get: 'A report of one page',
		before: 'Before anything changes in an ad account',
		does: [
			{ title: 'It compares two weeks.', text: 'Cost and orders side by side, for each campaign.' },
			{ title: 'It says what moved.', text: 'And it says what the numbers do not explain.' },
			{ title: 'It tidies your links.', text: 'One rule for campaign names in every link.' },
		],
		asks: [
			'Compare these two weeks, and show what moved.',
			'Which campaigns spent money with no orders?',
			'Make campaign links for these five pages.',
		],
		limits: [
			'It reads and reports. It changes no budget and no campaign.',
			'It does not read your ad accounts for this job. You upload the export.',
			'It shows what moved. It cannot always say why.',
		],
		apps: ['google-ads', 'meta-ads'],
	},
	{
		slug: 'seo',
		stage: 'early',
		group: 'win',
		coat: 'research',
		name: 'Search content',
		card: 'Find the pages to refresh, and get a brief for each.',
		title: 'Know which page to fix next.',
		lead: 'Shiba reads your search numbers and finds the pages that slipped. Each one gets a brief.',
		seoTitle: 'SEO content refresh: which page to fix next | Shiba',
		seoDescription:
			'Give Shiba a search export. Get a list of pages that slipped, and a brief that a person can follow. No bulk pages. In early access.',
		film: {
			kind: 'job',
			coat: 'research',
			name: 'Research',
			ask: 'Which of our articles should we refresh first?',
			title: 'Refresh list',
			plan: ['Read the search export', 'Pick the pages that slipped', 'Write one brief for each'],
			file: 'refresh-list.xlsx',
			head: 'Three pages to fix first',
			flag: 'The size guide lost a third of its visits.',
			why: 'Check the dates',
		},
		give: 'A search export and a page',
		get: 'A list, and a brief for each page',
		before: 'Before any page changes',
		does: [
			{
				title: 'It finds what slipped.',
				text: 'From your own export, with the numbers beside each page.',
			},
			{ title: 'It writes the brief.', text: 'The question, the outline and the missing answers.' },
			{ title: 'It suggests links.', text: 'Which of your pages should point to each other.' },
		],
		asks: [
			'Which five articles lost the most visits?',
			'Write a brief for a page about linen care.',
			'Which of these pages should link to each other?',
		],
		limits: [
			'It does not read Google Search Console. You upload the export.',
			'It compares your page with others only after a short setup of web search.',
			'It makes no pages in bulk, and it promises no rank.',
		],
		apps: ['webflow'],
	},
	{
		slug: 'market-watch',
		stage: 'early',
		group: 'win',
		coat: 'research',
		name: 'Market watch',
		card: 'Hear when a public page that you follow changes.',
		title: 'Hear about the change, not the noise.',
		lead: 'Give Shiba a short list of public pages. It tells you what changed, and when.',
		seoTitle: 'Market watch: hear when a public page changes | Shiba',
		seoDescription:
			'Give Shiba a short list of public pages. Get a note when one changes, with the text, the date and the address. In early access.',
		film: {
			kind: 'job',
			coat: 'research',
			name: 'Research',
			ask: 'What changed on these five price pages?',
			title: 'Market watch',
			plan: ['Read the five pages', 'Compare them with your notes', 'Write only what changed'],
			file: 'changes.docx',
			head: 'One of five pages changed',
			flag: 'The team plan now starts at ten people.',
			why: 'New on Monday',
		},
		give: 'A list of page addresses',
		get: 'A short note when something changes',
		before: 'Before it writes to your team',
		does: [
			{ title: 'It reads your list.', text: 'Only the public pages that you choose.' },
			{ title: 'It shows the proof.', text: 'The new text, the date and the address.' },
			{ title: 'It stays quiet.', text: 'No change means no message.' },
		],
		asks: [
			'Watch this price page, and tell me when it changes.',
			'What is new on these three pages since my last notes?',
			'Compare our plans with these two.',
		],
		limits: [
			'One routine watches one page today, not a list.',
			'The page must be small and public. Large pages do not work.',
			'A change makes a request. The work starts after your yes.',
			'Regular checks for a whole team are planned.',
		],
		apps: ['slack', 'email'],
	},
	{
		slug: 'leads',
		stage: 'early',
		group: 'win',
		coat: 'sales',
		name: 'New enquiries',
		card: 'Look into a new enquiry, and draft the first reply.',
		title: 'Know who asks before you answer.',
		lead: 'Shiba reads the enquiry, looks up the company, and says if it fits. Then it drafts a reply.',
		seoTitle: 'New enquiries: research, fit and a reply draft | Shiba',
		seoDescription:
			'Give Shiba an enquiry and your rules. Get a short company profile, and a yes or no on fit. The reply is a draft that you send. In early access.',
		film: {
			kind: 'job',
			coat: 'sales',
			name: 'Sales',
			ask: 'Look into this enquiry, and draft a reply.',
			title: 'New enquiry',
			plan: ['Read the message', 'Look up the company', 'Draft one reply'],
			file: 'enquiry.docx',
			head: 'A good fit, with one question',
			flag: 'They need delivery to two countries.',
			why: 'Can we do this?',
		},
		give: 'An enquiry, and your rules for a fit',
		get: 'A short profile and a reply draft',
		before: 'Before any reply goes out',
		does: [
			{ title: 'It looks them up.', text: 'What the company does, from public pages.' },
			{ title: 'It says if they fit.', text: 'By your own rules, with the reason.' },
			{ title: 'It drafts a reply.', text: 'One clear answer and one question.' },
		],
		asks: [
			'Does this enquiry fit our rules?',
			'What does this company do? Three lines.',
			'Draft a reply that asks about their date.',
		],
		limits: [
			'You bring each enquiry. It does not read your web form or inbox.',
			NO_SEARCH,
			'It collects no contacts. It writes to nobody who did not ask.',
		],
		apps: ['gmail', 'hubspot'],
	},
	{
		slug: 'crm',
		stage: 'early',
		group: 'win',
		coat: 'sales',
		name: 'Clean sales records',
		card: 'Find the deals with no news, and see a next step for each.',
		title: 'A sales list with no loose ends.',
		lead: 'Shiba finds deals with no news, missing names and wrong stages. Then it proposes each change.',
		seoTitle: 'Clean sales records: quiet deals and missing data | Shiba',
		seoDescription:
			'Give Shiba an export of your deals. Get a list of quiet deals, missing names and proposed changes. Nothing changes without you. In early access.',
		film: {
			kind: 'job',
			coat: 'sales',
			name: 'Sales',
			ask: 'Which deals have had no news for a month?',
			title: 'Quiet deals',
			plan: ['Read the open deals', 'Find those with no news', 'Propose one step for each'],
			file: 'quiet-deals.xlsx',
			head: 'Four deals need a next step',
			flag: 'The Oakline deal closes this week.',
			why: 'No reply since October',
		},
		give: 'Your deals, in a CSV file',
		get: 'A list of proposed changes',
		before: 'Before any record changes',
		does: [
			{ title: 'It finds quiet deals.', text: 'With the last contact, and who owns each one.' },
			{ title: 'It proposes the change.', text: 'The old value, the new value, and why.' },
			{ title: 'It leaves the list alone.', text: 'You decide, and you make the change.' },
		],
		asks: [
			'Which deals have no next step?',
			'Find contacts with no company name.',
			'Which deals are in the wrong stage, and why?',
		],
		limits: [
			'It does not read your sales app for this job. You upload an export.',
			'It changes no record. You get a list.',
			'It sees only what is in the file, not your calls or mail.',
		],
		apps: ['hubspot', 'salesforce', 'pipedrive'],
	},
	{
		slug: 'support',
		stage: 'early',
		group: 'serve',
		coat: 'support',
		name: 'Support inbox',
		card: 'Sort tickets, draft replies, and see what is urgent.',
		title: 'Clear the inbox. Keep the last word.',
		lead: 'Shiba sorts your tickets and drafts replies from your help pages. It marks what needs a person.',
		seoTitle: 'Support inbox: sorted tickets and reply drafts | Shiba',
		seoDescription:
			'Give Shiba a ticket export and your help pages. Get a sorted list with reply drafts, and a mark on the urgent ones. You send. In early access.',
		film: {
			kind: 'job',
			coat: 'support',
			name: 'Support',
			ask: 'Sort these tickets, and draft the easy replies.',
			title: 'Ticket review',
			plan: ['Read the new tickets', 'Group them by need', 'Draft replies from our help pages'],
			file: 'tickets.xlsx',
			head: 'Nine drafts, two for a person',
			flag: 'Yes, you can return worn items.',
			why: 'Not in your policy',
		},
		give: 'A ticket export and your help pages',
		get: 'A sorted list with reply drafts',
		before: 'Before each reply is sent',
		does: [
			{ title: 'It sorts by need.', text: 'Urgent first, then by kind of question.' },
			{ title: 'It uses your pages.', text: 'Each draft names the help page behind it.' },
			{
				title: 'It hands over the hard ones.',
				text: 'Angry, unclear or costly cases go to a person.',
			},
		],
		asks: [
			'Which of these tickets need a person today?',
			'Draft a reply to this return question.',
			'What do people ask most this month?',
		],
		limits: [
			'It drafts. You send each reply.',
			'It has no link to a help desk tool. You upload the tickets.',
			'It does not see new mail when it comes in.',
		],
		apps: ['gmail', 'slack'],
	},
	{
		slug: 'store',
		stage: 'early',
		group: 'serve',
		coat: 'operations',
		name: 'Online store',
		card: 'Ask about stock, returns and product pages.',
		title: 'Ask your shop a question.',
		lead: 'Upload an export. Shiba checks stock, returns and products, and shows the lines that it used.',
		seoTitle: 'Online store: stock, returns and product checks | Shiba',
		seoDescription:
			'Upload an export from your shop. Ask what runs out, why people return things and what is missing. It changes nothing. In early access.',
		film: {
			kind: 'job',
			coat: 'operations',
			name: 'Operations',
			ask: 'Which sizes run out before the weekend?',
			title: 'Stock check',
			plan: ['Read the stock export', 'Compare it with last week', 'List what runs out'],
			file: 'stock.xlsx',
			head: 'Two sizes run out by Friday',
			flag: 'Linen shirt, size M: 6 left.',
			why: 'Sold 9 last week',
		},
		give: 'An export from your shop',
		get: 'A list, with the lines behind it',
		before: 'Before any change in your shop',
		does: [
			{ title: 'It checks the stock.', text: 'What runs out, and when, from your own sales.' },
			{ title: 'It reads the returns.', text: 'The reasons that people give, in groups.' },
			{ title: 'It checks the products.', text: 'Missing sizes, photos or care notes.' },
		],
		asks: [
			'Which sizes run out this week?',
			'Why do people return the wool socks?',
			'Which products have no care instructions?',
		],
		limits: [
			'It has no link to Shopify. It works from your export.',
			'It changes no price, no stock and no product page.',
			'It does not talk to your customers.',
		],
		apps: ['shopify', 'stripe'],
	},
	{
		slug: 'data',
		stage: 'early',
		group: 'run',
		coat: 'research',
		name: 'Ask your data',
		card: 'Ask a table a question. Get the number and its rows.',
		title: 'Ask your spreadsheet. See the proof.',
		lead: 'Give Shiba a file and a question in plain words. The answer comes with the rows behind it.',
		seoTitle: 'Ask your spreadsheet a question, and see the rows | Shiba',
		seoDescription:
			'Give Shiba a CSV file and a question in plain words. Get a number, a chart and the rows behind them. In early access.',
		film: 'data',
		give: 'A CSV file',
		get: 'A number, a chart and an Excel sheet',
		before: 'Before it counts, so you agree on the rule',
		does: [
			{
				title: 'It agrees the rule first.',
				text: 'What counts as a sale? It asks before it counts.',
			},
			{ title: 'It shows the rows.', text: 'Each number comes with the lines that made it.' },
			{ title: 'It says what is missing.', text: 'Empty cells get a mark, not a guess.' },
		],
		asks: [
			'Which product brought in the most in October?',
			'Compare this month with last month. Show the three biggest changes.',
			'Which clients have not ordered since August?',
		],
		limits: [
			'We are still building the exact count over a whole table.',
			'The file library takes CSV, not Excel. Save your sheet as CSV first.',
			'It has no live link to your apps for this job.',
		],
		apps: ['google-sheets', 'stripe', 'hubspot'],
	},
	{
		slug: 'meeting-prep',
		stage: 'early',
		group: 'run',
		coat: 'research',
		name: 'Meeting prep',
		card: 'One page before a call: who, why and what is open.',
		title: 'Walk in knowing what is open.',
		lead: 'Shiba writes one page before the call. The people, the history, and what is still open.',
		seoTitle: 'Meeting prep: a brief of one page before a call | Shiba',
		seoDescription:
			'Give Shiba the invite and your notes. Get one page with the people, the history and what is still open. In early access.',
		film: {
			kind: 'job',
			coat: 'research',
			name: 'Research',
			ask: 'Prepare me for the Harbour call at ten.',
			title: 'Meeting brief',
			plan: ['Read the invite and our notes', 'Look up the company', 'List what is still open'],
			file: 'harbour-brief.docx',
			head: 'Two things are still open',
			flag: 'They asked for a lower price in May.',
			why: 'Check with Asha',
		},
		give: 'The invite and your notes',
		get: 'A brief of one page',
		before: 'Before it uses your calendar or mail',
		does: [
			{ title: 'It reads your notes.', text: 'What you agreed last time, and what is late.' },
			{
				title: 'It looks up the company.',
				text: 'What it does and what is new, from public pages.',
			},
			{ title: 'It writes three questions.', text: 'Good ones to ask when the talk slows down.' },
		],
		asks: [
			'Prepare me for this call. One page.',
			'What did we promise them last time?',
			'Give me three questions for this meeting.',
		],
		limits: [
			'You ask for each brief. A brief before every call is planned.',
			'It looks up the company only after a short setup of web search.',
			'It does not search the web for people.',
			'It does not read HubSpot for this job. Paste the history yourself.',
		],
		apps: ['google-calendar', 'gmail', 'hubspot'],
	},
	{
		slug: 'chief-of-staff',
		stage: 'early',
		group: 'run',
		coat: 'main',
		name: 'Morning list',
		card: 'One short list of what needs you today.',
		title: 'Start the day with one short list.',
		lead: 'Shiba looks at your calendar, mail and open jobs. Then it writes the few things that need you.',
		seoTitle: 'Morning list: the few things that need you today | Shiba',
		seoDescription:
			'One short list from your calendar, your mail and your open jobs. See who is waiting, and start from a first draft. In early access.',
		film: {
			kind: 'job',
			coat: 'main',
			name: 'Shiba',
			ask: 'What needs me today?',
			title: 'Morning list',
			plan: [
				'Look at the calendar for today',
				'Find mail that waits for you',
				'Write one short list',
			],
			file: 'today.docx',
			head: 'Three things need you',
			flag: 'Answer the client before noon.',
			why: 'Asked on Monday',
		},
		give: 'Your calendar, mail and open jobs',
		get: 'A list of three to five things',
		before: 'Before it reads an account, and before it sends',
		does: [
			{ title: 'It finds what waits.', text: 'Not every message. Only the open ones.' },
			{ title: 'It puts it in order.', text: 'By time, and by who is waiting.' },
			{ title: 'It starts the reply.', text: 'The first words are there. You finish and send.' },
		],
		asks: [
			'What needs me today?',
			'Who is waiting for a reply from me?',
			'What did I promise this week?',
		],
		limits: [
			'You ask for the list. A list every morning is planned.',
			'An employee reads only the mail that you pick, not the whole inbox.',
			'Reading your calendar for this job is not ready.',
		],
		apps: ['google-calendar', 'gmail', 'slack'],
	},
	{
		slug: 'bills',
		stage: 'early',
		group: 'run',
		coat: 'operations',
		name: 'Bills',
		card: 'Read a bill, check the sums, and prepare the entry.',
		title: 'Bills, read and checked.',
		lead: 'Upload a PDF. Shiba reads the supplier, the date and the total. It marks what does not add up.',
		seoTitle: 'Bills: read a PDF, check the sums, make one sheet | Shiba',
		seoDescription:
			'Upload bills as PDF files. Get one sheet with supplier, date, tax and total. What does not add up gets a mark. In early access.',
		film: {
			kind: 'job',
			coat: 'operations',
			name: 'Operations',
			ask: 'Read these bills, and check the totals.',
			title: 'Bill check',
			plan: ['Read each PDF', 'Check the sums', 'Prepare one line for each'],
			file: 'bills.xlsx',
			head: 'Five bills, one does not add up',
			flag: 'Total 480, but the lines make 460.',
			why: 'Ask the supplier',
		},
		give: 'Bills as PDF files',
		get: 'One checked sheet',
		before: 'Before it starts. It never pays a bill',
		does: [
			{ title: 'It reads the bill.', text: 'The supplier, the date, the tax and the total.' },
			{ title: 'It checks the sum.', text: 'The lines and the total must agree.' },
			{ title: 'It finds doubles.', text: 'The same bill twice gets a mark.' },
		],
		asks: [
			'Read these bills into one sheet.',
			'Which of these bills did we get twice?',
			'Which bills are due this week?',
		],
		limits: [
			'It cannot make an entry in your accounting app. You get a sheet.',
			'It does not read a photo of a bill. Use a PDF.',
			'It never pays a bill.',
		],
		apps: ['quickbooks', 'xero'],
	},
];

export const ALL_EARLY = USE_CASES.every((entry) => entry.stage === 'early');

/** Three jobs to read next: the same group first, then the others. */
export function closeTo(entry: UseCase): UseCase[] {
	const at = USE_CASES.indexOf(entry);
	const next = [...USE_CASES.slice(at + 1), ...USE_CASES.slice(0, at)];
	return [
		...next.filter((other) => other.group === entry.group),
		...next.filter((other) => other.group !== entry.group),
	].slice(0, 3);
}
