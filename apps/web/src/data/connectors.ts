/**
 * Every app on /connectors/ and its own page.
 *
 * The state is not written here. `connectorState` reads it from the product's
 * own lists, so a page cannot say more than the code does:
 * - built: a live row in the integration catalog that this app is bound to.
 * - setup: one of the featured apps for Composio, or a curated MCP preset.
 * - ask: anything else. It gets `noindex`, because there is nothing real to say yet.
 */
import { CURATED_MCP_VENDORS } from '@shiba/shared/curated-mcp-vendors';
import { INTEGRATION_CATALOG, type IntegrationNativeBinding } from '@shiba/shared/integration-catalog';
import { FEATURED_INTEGRATIONS } from '@shiba/shared/integration-featured-catalog';
import type { Coat } from '../lib/crew';

export const KINDS = {
	chat: 'Chat and email', files: 'Files and notes', sales: 'Sales', money: 'Money and shops',
	ads: 'Marketing', plan: 'Projects', code: 'Code', time: 'Calendar and calls',
} as const;
export type ConnectorKind = keyof typeof KINDS;

/** Label and `.tag` colour of each state. */
export const STATES = {
	built: { label: 'Built in', brief: 'Built in', tag: 'g' },
	setup: { label: 'Needs a short setup', brief: 'Setup', tag: '' },
	ask: { label: 'Ask for it', brief: 'Ask for it', tag: 'w' },
} as const;
export type ConnectorState = keyof typeof STATES;

export interface ConnectorJob { coat: Exclude<Coat, 'main'>; title: string; text: string }

interface Seed {
	slug: string;
	name: string;
	kind: ConnectorKind;
	/** File in public/integration-logos. Without one, the first letter shows. */
	logo?: string;
	/** Row in the integration catalog, when there is one. */
	catalog?: string;
	/** The native product path in that row that belongs to this app. */
	binding?: IntegrationNativeBinding;
	/** Catalog id of a curated MCP preset. */
	preset?: string;
	/** A part of Shiba with its own guide and no catalog row. */
	ownGuide?: boolean;
	line?: string;
	guide?: string;
	jobs?: ConnectorJob[];
	/** Limits a buyer should know. Each one comes from the guide or the product code. */
	know?: string[];
}

export interface Connector extends Seed {
	state: ConnectorState;
	/** How the setup works, for apps in the setup state. */
	through?: 'composio' | 'mcp';
	/** The page of this app in the marketplace, with its exact setup steps. */
	market?: string;
}

const CODE_JOBS: ConnectorJob[] = [
	{ coat: 'engineering', title: 'Fix a small bug', text: 'A branch, a test, and a note on what is not sure.' },
	{ coat: 'engineering', title: 'Explain an error', text: 'The likely cause, in plain words.' },
	{ coat: 'research', title: 'Update the docs', text: 'A draft that matches the code.' },
];
const REPORT_JOB: ConnectorJob = { coat: 'operations', title: 'Make a sales report', text: 'You send the numbers. You get a PDF and a sheet back.' };
const AD_JOBS: ConnectorJob[] = [
	{ coat: 'marketing', title: 'Write the weekly report', text: 'What you spent, and what it brought.' },
	{ coat: 'research', title: 'Find what changed', text: 'The campaigns that moved, and by how much.' },
	{ coat: 'marketing', title: 'Plan the next month', text: 'A draft plan with reasons. You change the budget.' },
];
const DESIGN_JOBS: ConnectorJob[] = [
	{ coat: 'research', title: 'Sum up the comments', text: 'What people asked for on one design, in one list.' },
	{ coat: 'engineering', title: 'Explain a design', text: 'Sizes, states and words, in a note for the developer.' },
	{ coat: 'marketing', title: 'Check the words', text: 'It reads each screen, and marks what does not fit.' },
];
const NOTE_JOBS: ConnectorJob[] = [
	{ coat: 'research', title: 'Write the recap', text: 'What you agreed, who does it, and what is not clear.' },
	{ coat: 'operations', title: 'List every promise', text: 'Each one with a name and a date, or a question mark.' },
	{ coat: 'sales', title: 'Draft the follow-up', text: 'A short email with the next steps. It stays a draft.' },
];
const TOOL_JOBS: ConnectorJob[] = [
	{ coat: 'support', title: 'Look up one order', text: 'Ask in plain words. It asks your system for the facts.' },
	{ coat: 'operations', title: 'Check a list', text: 'It reads each item, and marks what does not fit.' },
	{ coat: 'research', title: 'Write a short report', text: 'The numbers come from your own system.' },
];

/** Examples for a kind of app. They are not a promise for one app. */
export const KIND_JOBS: Record<ConnectorKind, ConnectorJob[]> = {
	chat: [
		{ coat: 'marketing', title: 'Draft a reply', text: 'It reads the mail and writes a draft. You send it.' },
		{ coat: 'operations', title: 'Sort what came in', text: 'It groups new messages by what they need.' },
		{ coat: 'support', title: 'Flag the urgent ones', text: 'It lists the messages that need a person today.' },
	],
	files: [
		{ coat: 'marketing', title: 'Write from your files', text: 'It uses your notes, and marks what has no source.' },
		{ coat: 'research', title: 'Compare three papers', text: 'One page, with the place of each fact.' },
		{ coat: 'operations', title: 'Find what is out of date', text: 'A list of old files, ready for your check.' },
	],
	sales: [
		{ coat: 'sales', title: 'Find quiet deals', text: 'A list of deals with no news, and why.' },
		{ coat: 'research', title: 'Prepare a call', text: 'One page about the company before you talk.' },
		{ coat: 'sales', title: 'Draft the follow-up', text: 'A short note for each open quote. It stays a draft.' },
	],
	money: [
		{ coat: 'operations', title: 'Check open invoices', text: 'Who has not paid, and since when.' },
		{ coat: 'research', title: 'Explain the month', text: 'What went up, what went down, with the numbers.' },
		{ coat: 'operations', title: 'Find what does not match', text: 'Lines that need a look before you close the month.' },
	],
	ads: [
		{ coat: 'marketing', title: 'Write the weekly report', text: 'What people read, and what they did next.' },
		{ coat: 'marketing', title: 'Draft three posts', text: 'In your own voice. You post them.' },
		{ coat: 'research', title: 'Find what changed', text: 'The pages or posts that moved, and by how much.' },
	],
	plan: [
		{ coat: 'operations', title: 'Write the Monday list', text: 'What is open, what waits, and on whom.' },
		{ coat: 'engineering', title: 'Start from an issue', text: 'It plans the work, then waits for your yes.' },
		{ coat: 'operations', title: 'Chase late work', text: 'A draft message for each late job.' },
	],
	code: CODE_JOBS,
	time: [
		{ coat: 'research', title: 'Prepare the next call', text: 'One page: who, why, and what is open.' },
		{ coat: 'operations', title: 'Write the week ahead', text: 'Your meetings in one list, with what each one needs.' },
		{ coat: 'sales', title: 'Find a free hour', text: 'Three times that suit both sides.' },
	],
};

const APPROVERS = 'Only people on your approver list can say yes.';
const EACH_ACTION = 'Each action in this app asks you first. That includes a read.';

const SEEDS: Seed[] = [
	{
		slug: 'slack', name: 'Slack', kind: 'chat', logo: 'slack-icon.svg', catalog: 'slack', binding: 'slack', guide: '/docs/slack/',
		line: 'Ask for a job and approve it in the same thread.', jobs: [CODE_JOBS[0]!, CODE_JOBS[1]!, REPORT_JOB],
		know: [APPROVERS, 'Files can come back in the same thread, when your setup allows it.', 'In a channel with another company, a person checks each reply first.'],
	},
	{
		slug: 'microsoft-teams', name: 'Microsoft Teams', kind: 'chat', logo: 'microsoft-teams.svg', catalog: 'microsoft-teams', binding: 'teams', guide: '/docs/teams-setup/',
		line: 'Ask for a job and approve it from a Teams chat.', jobs: CODE_JOBS,
		know: ['In a channel, start with @Shiba. It ignores other messages.', 'Name a GitHub repository, or set one for the chat.', 'Your Teams admin must allow the Shiba app.'],
	},
	{
		slug: 'telegram', name: 'Telegram', kind: 'chat', logo: 'telegram.svg', catalog: 'telegram', binding: 'telegram', guide: '/docs/telegram/',
		line: 'Send a job to a bot, and answer its approval card.', jobs: [CODE_JOBS[0]!, CODE_JOBS[1]!, REPORT_JOB],
		know: [APPROVERS, 'It works in a direct message and in a group.', 'You answer the request in Telegram, not in the dashboard.'],
	},
	{
		slug: 'discord', name: 'Discord', kind: 'chat', logo: 'discord-icon.svg', catalog: 'discord', binding: 'discord', guide: '/docs/discord/',
		line: 'Use one command in a channel to ask for a job.', jobs: CODE_JOBS,
		know: [APPROVERS, 'Name a GitHub repository, or set one for the channel.', 'You answer the request in Discord, not in the dashboard.'],
	},
	{
		slug: 'email', name: 'Email', kind: 'chat', catalog: 'shiba-mailbox', binding: 'mailbox', guide: '/docs/email/',
		line: 'Send a job by email. You still approve it in Shiba.', jobs: CODE_JOBS,
		know: ['An email can ask for work. It can never approve it.', 'Only senders on your list can ask.', 'Shiba does not give attached files to the job.'],
	},
	{
		slug: 'gmail', name: 'Gmail', kind: 'chat', logo: 'google-gmail.svg', catalog: 'gmail-calendar', binding: 'gmail', guide: '/docs/connections/',
		line: 'Search and read your mail. The built-in part cannot send.',
		know: ['The built-in part can only read. It cannot change your mail.', 'Drafts in Gmail need one more setup, through Composio.', 'You choose which employee may read your mail.'],
	},
	{
		slug: 'github', name: 'GitHub', kind: 'code', logo: 'github-icon.svg', catalog: 'github', binding: 'github', guide: '/docs/github/',
		line: 'Work in one repository, then ask for a pull request.',
		know: ['You choose the repository and the branch.', 'The first yes starts the work. A pull request asks again.', 'Shiba does not merge the pull request for you.'],
	},
	{
		slug: 'linear', name: 'Linear', kind: 'plan', logo: 'linear-icon.svg', catalog: 'linear', binding: 'linear', guide: '/docs/linear-agent-session/',
		line: 'Give an issue to an employee from Linear.', jobs: CODE_JOBS,
		know: ['We still test this one. Start with one small issue.', 'You approve the job in Shiba.', 'The result stays in Shiba. It does not go back to Linear yet.'],
	},
	{
		slug: 'api', name: 'Your own API', kind: 'code', ownGuide: true, guide: '/docs/custom-apis/',
		line: 'Add any web API once, and choose who may use it.', jobs: TOOL_JOBS,
		know: ['It is off until the person who runs Shiba turns it on.', 'Each call starts at Ask. You can change that for one employee.', 'The key stays out of the job, the card and the result.'],
	},
	{
		slug: 'mcp', name: 'MCP servers', kind: 'code', catalog: 'external-mcp', binding: 'external_mcp', guide: '/docs/mcp/',
		line: 'Add a remote tool server, then review each tool.', jobs: TOOL_JOBS,
		know: ['New tools start off. You read each one, then turn it on.', 'A tool that can change something asks you for each call.', 'The server must be on the web. A local one does not work.'],
	},
	{
		slug: 'webhooks', name: 'Webhooks', kind: 'code', catalog: 'generic-webhook', binding: 'generic_webhook', guide: '/docs/automation-reference/#signed-inbound-webhooks',
		line: 'Let another system ask for a job that you saved.',
		jobs: [
			{ coat: 'engineering', title: 'Look at a failed check', text: 'Your build sends a signal. Shiba looks for the cause.' },
			{ coat: 'engineering', title: 'Start from a bug report', text: 'Your form sends the report. Shiba plans a small fix.' },
			{ coat: 'research', title: 'Update the docs', text: 'A release sends a signal. Shiba drafts the change.' },
		],
		know: ['Each signal must have your secret signature.', 'It works on a job in a GitHub repository.', 'A signal is not a yes. The job still waits for a person.'],
	},

	{ slug: 'outlook', name: 'Outlook', kind: 'chat', logo: 'microsoftoutlook.svg', catalog: 'outlook-calendar', line: 'Read mail and prepare drafts. A send needs your yes.', know: [EACH_ACTION, 'You choose which employee may use your mail.'] },
	{ slug: 'google-calendar', name: 'Google Calendar', kind: 'time', logo: 'google-calendar.svg', catalog: 'gmail-calendar', line: 'See events, and when people are free.', know: [EACH_ACTION, 'Gmail and Google Calendar are two separate setups.'] },
	{ slug: 'google-drive', name: 'Google Drive', kind: 'files', logo: 'google-drive.svg', catalog: 'google-drive-docs-sheets', line: 'Find and read shared files. Changes need your yes.', know: [EACH_ACTION, 'It can reach only what your own Google account can open.'] },
	{ slug: 'notion', name: 'Notion', kind: 'files', logo: 'notion-icon.svg', catalog: 'notion', preset: 'notion', line: 'Search and read the pages that you share.', know: [EACH_ACTION, 'It sees only the pages and databases that you share with it.'] },
	{ slug: 'hubspot', name: 'HubSpot', kind: 'sales', logo: 'hubspot.svg', catalog: 'hubspot', line: 'Read contacts, companies and deals.', know: [EACH_ACTION, 'A sales employee does not get your CRM by itself. You give it access.'] },
	{ slug: 'stripe', name: 'Stripe', kind: 'money', logo: 'stripe.svg', catalog: 'stripe', preset: 'stripe', line: 'Read payments, invoices and customers.', know: [EACH_ACTION, 'It is made to read. You make payments and refunds yourself.'] },
	{ slug: 'google-ads', name: 'Google Ads', kind: 'ads', logo: 'google-ads.svg', catalog: 'google-ads', line: 'Read what each campaign spends and brings.', jobs: AD_JOBS, know: [EACH_ACTION, 'It is made for reports. You change the budget yourself.'] },
	{ slug: 'meta-ads', name: 'Meta Ads', kind: 'ads', logo: 'meta.svg', catalog: 'meta-ads', line: 'Read what each ad account spends and brings.', jobs: AD_JOBS, know: [EACH_ACTION, 'It is made for reports. You change the budget yourself.'] },
	{
		slug: 'jira', name: 'Jira', kind: 'plan', logo: 'jira.svg', catalog: 'jira-atlassian', preset: 'jira-atlassian', line: 'Find and read issues. Changes need your yes.',
		know: ['Tools start off. You read each one, then turn it on.', 'A tool that can change an issue asks you for each call.'],
	},
	{
		slug: 'sentry', name: 'Sentry', kind: 'code', logo: 'sentry-icon.svg', catalog: 'sentry', preset: 'sentry', line: 'Read the errors from your live app.',
		jobs: [CODE_JOBS[1]!, { coat: 'operations', title: 'Sort new errors', text: 'It groups them, and says which one to fix first.' }, CODE_JOBS[0]!],
		know: ['Tools start off. You read each one, then turn it on.', 'You sign in with Sentry. A pasted key does not work.'],
	},
	{
		slug: 'posthog', name: 'PostHog', kind: 'ads', logo: 'posthog-icon.svg', catalog: 'posthog', preset: 'posthog', line: 'Read how people use your product.',
		jobs: [{ coat: 'research', title: 'Explain the week', text: 'What people used more, and what they used less.' }, { coat: 'research', title: 'Find where people stop', text: 'The step that most people do not finish.' }, KIND_JOBS.ads[0]!],
		know: ['Tools start off. You read each one, then turn it on.', 'A tool that can change something asks you for each call.'],
	},

	{ slug: 'google-sheets', name: 'Google Sheets', kind: 'files', logo: 'googlesheets.svg', catalog: 'google-drive-docs-sheets' },
	{ slug: 'google-docs', name: 'Google Docs', kind: 'files', logo: 'googledocs.svg', catalog: 'google-drive-docs-sheets' },
	{ slug: 'onedrive', name: 'OneDrive', kind: 'files', logo: 'microsoft-onedrive.svg', catalog: 'onedrive' },
	{ slug: 'dropbox', name: 'Dropbox', kind: 'files', logo: 'dropbox.svg', catalog: 'dropbox' },
	{ slug: 'airtable', name: 'Airtable', kind: 'files', logo: 'airtable.svg', catalog: 'airtable' },
	{ slug: 'confluence', name: 'Confluence', kind: 'files', logo: 'confluence.svg', catalog: 'confluence' },
	{ slug: 'salesforce', name: 'Salesforce', kind: 'sales', logo: 'salesforce.svg', catalog: 'salesforce' },
	{ slug: 'pipedrive', name: 'Pipedrive', kind: 'sales', logo: 'pipedrive.svg', catalog: 'pipedrive' },
	{ slug: 'close', name: 'Close', kind: 'sales', logo: 'close.svg', catalog: 'close' },
	{ slug: 'apollo', name: 'Apollo', kind: 'sales', logo: 'apollo.ico', catalog: 'apollo' },
	{ slug: 'attio', name: 'Attio', kind: 'sales', logo: 'attio.ico', catalog: 'attio' },
	{ slug: 'affinity', name: 'Affinity', kind: 'sales', logo: 'affinity.png', catalog: 'affinity' },
	{ slug: 'gong', name: 'Gong', kind: 'sales', logo: 'gong.png', catalog: 'gong-zoominfo' },
	{ slug: 'zoominfo', name: 'ZoomInfo', kind: 'sales', logo: 'zoominfo.png', catalog: 'gong-zoominfo' },
	{ slug: 'shopify', name: 'Shopify', kind: 'money', logo: 'shopify.svg', catalog: 'shopify' },
	{ slug: 'quickbooks', name: 'QuickBooks', kind: 'money', logo: 'quickbooks.svg', catalog: 'quickbooks' },
	{ slug: 'xero', name: 'Xero', kind: 'money', logo: 'xero.svg', catalog: 'xero' },
	{ slug: 'square', name: 'Square', kind: 'money', logo: 'square.svg', catalog: 'square' },
	{ slug: 'paypal', name: 'PayPal', kind: 'money', logo: 'paypal.svg' },
	{ slug: 'linkedin', name: 'LinkedIn', kind: 'ads', logo: 'linkedin-icon.svg', catalog: 'linkedin' },
	{ slug: 'instagram', name: 'Instagram', kind: 'ads', logo: 'instagram-icon.svg', catalog: 'instagram' },
	{ slug: 'x', name: 'X', kind: 'ads', logo: 'twitter.svg', catalog: 'x-twitter' },
	{ slug: 'youtube', name: 'YouTube', kind: 'ads', logo: 'youtube-icon.svg', catalog: 'youtube' },
	{ slug: 'klaviyo', name: 'Klaviyo', kind: 'ads', logo: 'klaviyo.png', catalog: 'klaviyo-brevo' },
	{ slug: 'brevo', name: 'Brevo', kind: 'ads', logo: 'brevo.svg', catalog: 'klaviyo-brevo' },
	{ slug: 'webflow', name: 'Webflow', kind: 'ads', logo: 'webflow.svg', catalog: 'webflow' },
	{ slug: 'wix', name: 'Wix', kind: 'ads', logo: 'wix.svg', catalog: 'wix' },
	{ slug: 'asana', name: 'Asana', kind: 'plan', logo: 'asana-icon.svg', catalog: 'monday-clickup-asana' },
	{ slug: 'clickup', name: 'ClickUp', kind: 'plan', logo: 'clickup.svg', catalog: 'monday-clickup-asana' },
	{ slug: 'monday', name: 'monday.com', kind: 'plan', logo: 'monday-icon.svg', catalog: 'monday-clickup-asana' },
	{ slug: 'trello', name: 'Trello', kind: 'plan', logo: 'trello.svg', catalog: 'trello' },
	// Figma has a preset, but Figma lets in only the clients that it approves. See `closedPreset`.
	{ slug: 'figma', name: 'Figma', kind: 'plan', logo: 'figma.svg', catalog: 'figma', preset: 'figma', jobs: DESIGN_JOBS },
	{ slug: 'gitlab', name: 'GitLab', kind: 'code', logo: 'gitlab-icon.svg', catalog: 'gitlab' },
	{ slug: 'vercel', name: 'Vercel', kind: 'code', logo: 'vercel.svg', catalog: 'vercel' },
	{ slug: 'supabase', name: 'Supabase', kind: 'code', logo: 'supabase.svg', catalog: 'supabase' },
	{ slug: 'calendly', name: 'Calendly', kind: 'time', logo: 'calendly.svg', catalog: 'calendly' },
	{ slug: 'cal', name: 'Cal.com', kind: 'time', logo: 'cal.svg', catalog: 'cal' },
	{ slug: 'zoom', name: 'Zoom', kind: 'time', logo: 'zoom.svg', catalog: 'zoom' },
	{ slug: 'granola', name: 'Granola', kind: 'time', logo: 'granola.png', catalog: 'granola-meetings', jobs: NOTE_JOBS },
];

/** The vendor refuses clients that it did not approve, and Shiba is not approved yet. */
const closedPreset = (notice: string): boolean => /restricts access to approved/i.test(notice);

/** What the product's own lists say about one app. */
export function connectorState(app: Pick<Seed, 'slug' | 'catalog' | 'binding' | 'preset' | 'ownGuide'>): { state: ConnectorState; through?: 'composio' | 'mcp' } {
	const row = INTEGRATION_CATALOG.find((entry) => entry.id === app.catalog);
	if (app.ownGuide || (app.binding && row?.status === 'live' && row.nativeBinding === app.binding)) return { state: 'built' };
	if (FEATURED_INTEGRATIONS.some((entry) => entry.id === app.slug)) return { state: 'setup', through: 'composio' };
	const preset = CURATED_MCP_VENDORS.find((vendor) => vendor.catalogId === app.preset);
	if (preset && !closedPreset(preset.setupNotice)) return { state: 'setup', through: 'mcp' };
	return { state: 'ask' };
}

const ORDER = Object.keys(STATES);

/** Every app, with the ones you can use today first. */
export const CONNECTORS: Connector[] = SEEDS.map((seed) => {
	const found = connectorState(seed);
	const market = found.through === 'mcp' ? `mcp-${seed.preset}` : seed.catalog && `integration-${seed.catalog}`;
	return { ...seed, ...found, market: market && found.state !== 'ask' ? `/marketplace/${market}/` : undefined };
}).sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));

export const connectorPath = (app: Pick<Connector, 'slug'>): string => `/connectors/${app.slug}/`;
export const connectorJobs = (app: Connector): ConnectorJob[] => app.jobs ?? KIND_JOBS[app.kind];
