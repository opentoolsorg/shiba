import type { Coat } from '../lib/crew';
import { BUSINESSES } from './businesses';
import { CREW } from './crew';
import { USE_CASES } from './use-cases';

export interface SiteLink {
	title: string;
	text: string;
	href: string;
	coat?: Coat;
}
export type SiteMenu =
	| { kind: 'link'; label: string; href: string; active: string[] }
	| { kind: 'menu'; id: string; label: string; active: string[]; links: SiteLink[]; all?: { label: string; href: string }; feature?: SiteLink };

/** The jobs that the menu shows. The page has all of them. */
const MENU_JOBS = ['data', 'call-follow-up', 'content', 'support'];

export const EARLY_ACCESS = '/waitlist/';
export const APP_URL = 'https://app.tryshiba.dev/tasks/';

/** The one menu that every page shares, the docs included. */
export const SITE_MENU: SiteMenu[] = [
	{
		kind: 'menu', id: 'product', label: 'Product', active: ['/how-it-works/', '/company-brain/', '/security/', '/features/', '/marketplace/'],
		links: [
			{ title: 'How it works', text: 'One job, from ask to done', href: '/how-it-works/' },
			{ title: 'Company brain', text: 'Your company facts, each with its source', href: '/company-brain/' },
			{ title: 'Connectors', text: 'Slack, Gmail, HubSpot and more', href: '/connectors/' },
			{ title: 'Security', text: 'What it can reach, and what it cannot', href: '/security/' },
			{ title: 'Marketplace', text: 'Employees, skills and tools to start from', href: '/marketplace/' },
			{ title: 'All features', text: 'Every part, in one list', href: '/features/' },
		],
		feature: { title: 'Watch one job', text: 'See Shiba plan, ask and finish.', href: '/how-it-works/', coat: 'main' },
	},
	{
		kind: 'menu', id: 'employees', label: 'Employees', active: ['/employees/'],
		links: CREW.map((c) => ({ title: c.name, text: c.soon ? 'Preview' : c.does[0], href: `/employees/#${c.id}`, coat: c.id })),
		all: { label: 'Meet the whole crew', href: '/employees/' },
	},
	{
		kind: 'menu', id: 'use-cases', label: 'Use cases', active: ['/use-cases/', '/industries/'],
		links: [
			...MENU_JOBS.flatMap((slug) => USE_CASES.filter((u) => u.slug === slug)).map((u) => ({ title: u.name, text: u.card, href: `/use-cases/${u.slug}/`, coat: u.coat })),
			...BUSINESSES.map((b) => ({ title: b.name, text: b.menu, href: `/industries/${b.slug}/`, coat: b.coat })),
		],
		all: { label: 'All use cases', href: '/use-cases/' },
	},
	{ kind: 'link', label: 'Connectors', href: '/connectors/', active: ['/connectors/'] },
	{ kind: 'link', label: 'Prices', href: '/pricing/', active: ['/pricing/'] },
	{
		kind: 'menu', id: 'resources', label: 'Resources', active: ['/docs/', '/reference/', '/blog/', '/research/'],
		links: [
			{ title: 'Docs', text: 'A guide for every part', href: '/docs/' },
			{ title: 'Blog', text: 'Guides and engineering notes', href: '/blog/' },
			{ title: 'First steps', text: 'Give one job, and check it', href: '/docs/getting-started/' },
			{ title: 'Research', text: 'Notes on approvals and self-hosting', href: '/research/' },
			{ title: 'API reference', text: 'Every call, with an example', href: '/reference/api/' },
			{ title: 'Product status', text: 'What works today, and what is planned', href: '/docs/product-status/' },
			{ title: 'Run it yourself', text: 'Open source, in your own Cloudflare account', href: '/docs/self-hosting/' },
			{ title: 'GitHub', text: 'The code, and where to report a problem', href: 'https://github.com/opentoolsorg/shiba' },
		],
		feature: { title: 'New to Shiba?', text: 'Read the first steps, then give one small job.', href: '/docs/getting-started/', coat: 'research' },
	},
];

export const FOOTER_COLUMNS: { title: string; links: { label: string; href: string }[] }[] = [
	{ title: 'Product', links: [
		{ label: 'How it works', href: '/how-it-works/' }, { label: 'Company brain', href: '/company-brain/' }, { label: 'Features', href: '/features/' }, { label: 'Use cases', href: '/use-cases/' }, { label: 'Connectors', href: '/connectors/' },
		{ label: 'Marketplace', href: '/marketplace/' }, { label: 'Security', href: '/security/' }, { label: 'Prices', href: '/pricing/' },
	] },
	{ title: 'Employees', links: CREW.map((c) => ({ label: c.name, href: `/employees/#${c.id}` })) },
	{ title: 'For your business', links: [...BUSINESSES.map((b) => ({ label: b.name, href: `/industries/${b.slug}/` })), { label: 'All industries', href: '/industries/' }] },
	{ title: 'Resources', links: [
		{ label: 'Docs', href: '/docs/' }, { label: 'First steps', href: '/docs/getting-started/' }, { label: 'Run it yourself', href: '/docs/self-hosting/' },
		{ label: 'API guide', href: '/docs/api/' }, { label: 'Product status', href: '/docs/product-status/' }, { label: 'Blog', href: '/blog/' }, { label: 'Research', href: '/research/' },
	] },
	{ title: 'Shiba', links: [
		{ label: 'About', href: '/about/' }, { label: 'Why Shiba', href: '/why-shiba/' }, { label: 'Licensing', href: '/licensing/' }, { label: 'GitHub', href: 'https://github.com/opentoolsorg/shiba' },
		{ label: 'Privacy', href: '/privacy/' }, { label: 'Terms', href: '/terms/' },
	] },
];
