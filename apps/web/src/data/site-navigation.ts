import {
	ApiIcon, BookOpen01Icon, Brain02Icon, BrowserIcon, BubbleChatIcon, Calendar03Icon, CheckListIcon, CloudServerIcon, FavouriteIcon,
	File02Icon, GithubIcon, ListViewIcon, Mail01Icon, MicroscopeIcon, News01Icon, Note01Icon, PlayCircleIcon, PlugSocketIcon, Rocket01Icon,
	Shield01Icon, SourceCodeIcon, Store01Icon, ThumbsUpIcon, UserAdd01Icon, UserGroupIcon, UserMultiple02Icon, Wrench01Icon,
} from '@hugeicons/core-free-icons';
import type { BusinessType } from '@shiba/shared';
import type { Coat } from '../lib/crew';
import { AGENT_GROUPS } from './agents';
import { BUSINESSES } from './businesses';
import type { IconSvgObject } from './marketing-navigation';
import { USE_CASES } from './use-cases';

interface SiteLink {
	title: string;
	text: string;
	href: string;
}
interface SiteGroup {
	title: string;
	/** The colour behind the icons of this group. */
	coat: Coat;
	/** Two columns of links. */
	wide?: boolean;
	/** Each link shows an icon, or the face of a crew member. */
	links: (SiteLink & ({ icon: IconSvgObject } | { coat: Coat }))[];
}
type SiteMenu =
	| { kind: 'link'; label: string; href: string; active: string[] }
	| { kind: 'menu'; id: string; label: string; active: string[]; groups: SiteGroup[]; feature?: SiteLink & { coat: Coat }; all?: { label: string; href: string }[] };

/** Menu links for some of the jobs, each with a shorter text than its page has. */
const jobs = (texts: Record<string, string>) =>
	Object.entries(texts).flatMap(([slug, text]) => USE_CASES.filter((u) => u.slug === slug).map((u) => ({ title: u.name, text, href: `/use-cases/${slug}/`, coat: u.coat })));

/** The second button of a sales block. The main one is `TALK` in custom-agents.ts. */
export const EARLY = { label: 'Get early access', href: '/waitlist/' };
export const APP_URL = 'https://app.tryshiba.dev/tasks/';
/** The form to ask for an invitation, in the app. */
export const ACCESS_URL = new URL('/app/?access=request', APP_URL).href;
/** Opens the setup of the app with one ready team, or the same form for a person with no account. */
export const teamUrl = (type: BusinessType) => `${ACCESS_URL}&team=${type}`;

/** The one menu that every page shares, the docs included. */
export const SITE_MENU: SiteMenu[] = [
	{
		kind: 'menu', id: 'product', label: 'Product', active: ['/how-it-works/', '/company-brain/', '/custom-agents/', '/connectors/', '/security/', '/features/'],
		groups: [
			{ title: 'Your AI employees', coat: 'main', links: [
				{ title: 'Agents', text: 'One for each kind of job', href: '/agents/', icon: UserGroupIcon },
				{ title: 'Company brain', text: 'Facts with their sources', href: '/company-brain/', icon: Brain02Icon },
				{ title: 'Team rooms', text: 'People and AI in one chat', href: '/docs/collaboration/', icon: UserMultiple02Icon },
				{ title: 'Custom agents', text: 'Built with our engineers', href: '/custom-agents/', icon: Wrench01Icon },
			] },
			{ title: 'How they work', coat: 'research', links: [
				{ title: 'How it works', text: 'One job, from ask to done', href: '/how-it-works/', icon: PlayCircleIcon },
				{ title: 'Live browser', text: 'Watch each step, or take over', href: '/docs/browser/', icon: BrowserIcon },
				{ title: 'Files', text: 'Drafts and reports to check', href: '/docs/artifacts/', icon: File02Icon },
				{ title: 'Regular work', text: 'The same job, on a schedule', href: '/docs/automations/', icon: Calendar03Icon },
			] },
			{ title: 'Your tools', coat: 'operations', links: [
				{ title: 'Connectors', text: 'Slack, Gmail, HubSpot and more', href: '/connectors/', icon: PlugSocketIcon },
				{ title: 'Skills', text: 'Good instructions, saved once', href: '/docs/skills/', icon: Note01Icon },
				{ title: 'Custom APIs', text: 'Connect a system of your own', href: '/docs/custom-apis/', icon: SourceCodeIcon },
			] },
			{ title: 'You stay in control', coat: 'engineering', links: [
				{ title: 'Approvals', text: 'No run starts before your yes', href: '/features/approval-gates/', icon: ThumbsUpIcon },
				{ title: 'Security', text: 'What it can and cannot reach', href: '/security/', icon: Shield01Icon },
				{ title: 'Run records', text: 'What each run did, step by step', href: '/features/reviewable-runs/', icon: ListViewIcon },
				{ title: 'Run it yourself', text: 'Open source, in your own account', href: '/docs/self-hosting/', icon: CloudServerIcon },
			] },
		],
		feature: { title: 'Want us to build it with you?', text: 'A Shiba engineer sets up an agent for your job.', href: '/custom-agents/', coat: 'engineering' },
		all: [{ label: 'All features', href: '/features/' }],
	},
	{
		kind: 'menu', id: 'agents', label: 'Agents', active: ['/agents/', '/use-cases/', '/industries/'],
		groups: [
			{ title: 'By kind of work', coat: 'main', links: AGENT_GROUPS.map((g) => ({ title: g.name, text: g.menu, href: `/agents/?group=${g.id}`, coat: g.coat })) },
			{ title: 'Good first jobs', coat: 'sales', links: jobs({
				'call-follow-up': 'A recap and an email draft',
				content: 'One brief, three drafts',
				support: 'Tickets sorted, replies drafted',
				'meeting-prep': 'One page before a call',
				data: 'The number, and its rows',
				bills: 'Sums checked, entry prepared',
			}) },
			{ title: 'Your business', coat: 'operations', links: BUSINESSES.map((b) => ({ title: b.name, text: b.menu, href: `/industries/${b.slug}/`, coat: b.coat })) },
			{ title: 'Make your own', coat: 'research', links: [
				{ title: 'Write your own', text: 'Pick a role, and say what to do', href: '/docs/employees/', icon: UserAdd01Icon },
				{ title: 'Templates', text: 'Start from a ready-made role', href: '/docs/templates/', icon: CheckListIcon },
				{ title: 'In Slack', text: 'With its own name and picture', href: '/docs/slack-employees/', icon: BubbleChatIcon },
			] },
		],
		all: [{ label: 'All agents', href: '/agents/' }, { label: 'Teams by business', href: '/agents/?tab=teams' }, { label: 'All industries', href: '/industries/' }],
	},
	{ kind: 'link', label: 'For teams', href: '/for-teams/', active: ['/for-teams/'] },
	{ kind: 'link', label: 'Pricing', href: '/pricing/', active: ['/pricing/'] },
	{
		kind: 'menu', id: 'resources', label: 'Resources', active: ['/docs/', '/reference/', '/blog/', '/research/', '/why-shiba/', '/marketplace/'],
		groups: [
			{ title: 'Learn', coat: 'engineering', links: [
				{ title: 'First steps', text: 'Give one job, and check it', href: '/docs/getting-started/', icon: Rocket01Icon },
				{ title: 'Docs', text: 'A guide for every part', href: '/docs/', icon: BookOpen01Icon },
				{ title: 'API reference', text: 'Every call, with an example', href: '/reference/api/', icon: ApiIcon },
				{ title: 'Early access', text: 'Join the list, for free', href: EARLY.href, icon: Mail01Icon },
			] },
			{ title: 'Read', coat: 'research', links: [
				{ title: 'Blog', text: 'Guides and engineering notes', href: '/blog/', icon: News01Icon },
				{ title: 'Research', text: 'Notes on approvals and self-hosting', href: '/research/', icon: MicroscopeIcon },
				{ title: 'Why Shiba', text: 'What is different about it', href: '/why-shiba/', icon: FavouriteIcon },
			] },
			{ title: 'Open source', coat: 'operations', links: [
				{ title: 'GitHub', text: 'The code, and where to report', href: 'https://github.com/opentoolsorg/shiba', icon: GithubIcon },
				{ title: 'Run it yourself', text: 'In your own Cloudflare account', href: '/docs/self-hosting/', icon: CloudServerIcon },
				{ title: 'Marketplace', text: 'Skills, plugins and set-up steps', href: '/marketplace/', icon: Store01Icon },
				{ title: 'Product status', text: 'What works today', href: '/docs/product-status/', icon: ListViewIcon },
			] },
		],
	},
];

export const FOOTER_COLUMNS: { title: string; links: { label: string; href: string }[] }[] = [
	{ title: 'Product', links: [
		{ label: 'How it works', href: '/how-it-works/' }, { label: 'Company brain', href: '/company-brain/' }, { label: 'Custom agents', href: '/custom-agents/' }, { label: 'Features', href: '/features/' }, { label: 'Agents', href: '/agents/' }, { label: 'Connectors', href: '/connectors/' },
		{ label: 'Marketplace', href: '/marketplace/' }, { label: 'Security', href: '/security/' }, { label: 'For teams', href: '/for-teams/' }, { label: 'Pricing', href: '/pricing/' }, { label: 'Book a demo', href: '/demo/' }, { label: 'Early access', href: EARLY.href },
	] },
	{ title: 'Agents', links: [...AGENT_GROUPS.map((g) => ({ label: g.name, href: `/agents/?group=${g.id}` })), { label: 'Teams by business', href: '/agents/?tab=teams' }] },
	{ title: 'For your business', links: [...BUSINESSES.map((b) => ({ label: b.name, href: `/industries/${b.slug}/` })), { label: 'All industries', href: '/industries/' }] },
	{ title: 'Resources', links: [
		{ label: 'Docs', href: '/docs/' }, { label: 'First steps', href: '/docs/getting-started/' }, { label: 'Run it yourself', href: '/docs/self-hosting/' },
		{ label: 'API guide', href: '/docs/api/' }, { label: 'Product status', href: '/docs/product-status/' }, { label: 'Blog', href: '/blog/' }, { label: 'Research', href: '/research/' },
	] },
	{ title: 'Shiba', links: [
		{ label: 'About', href: '/about/' }, { label: 'Why Shiba', href: '/why-shiba/' }, { label: 'Shiba and Viktor', href: '/compare/viktor/' }, { label: 'Licensing', href: '/licensing/' }, { label: 'GitHub', href: 'https://github.com/opentoolsorg/shiba' },
		{ label: 'Privacy', href: '/privacy/' }, { label: 'Terms', href: '/terms/' },
	] },
];
