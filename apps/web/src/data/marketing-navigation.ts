import {
	Briefcase01Icon,
	Building03Icon,
	BookOpen01Icon,
	BrainIcon,
	Calculator01Icon,
	Camera01Icon,
	CheckListIcon,
	CheckmarkBadge01Icon,
	ChartEvaluationIcon,
	ComputerTerminal01Icon,
	FileCheckIcon,
	FolderLockIcon,
	Home01Icon,
	Hotel01Icon,
	Idea01Icon,
	Layers01Icon,
	Legal01Icon,
	Megaphone01Icon,
	Money01Icon,
	News01Icon,
	PaintBrush01Icon,
	Pen01Icon,
	Rocket01Icon,
	Search01Icon,
	ServerIcon,
	ShieldUserIcon,
	ShoppingCart01Icon,
	Store01Icon,
	Target01Icon,
	UserAdd01Icon,
	UserGroupIcon,
	ValidationApprovalIcon,
	WorkflowIcon,
} from '@hugeicons/core-free-icons';
import { INDUSTRIES } from './marketing-catalogs';

export type IconSvgObject = readonly (readonly [
	string,
	{ readonly [key: string]: string | number },
])[];

export interface MarketingNavItem {
	title: string;
	description?: string;
	href: string;
	icon?: IconSvgObject;
}

/** A header entry that opens a small panel of links. */
export interface MarketingNavMenu {
	kind: 'menu';
	id: string;
	label: string;
	activePrefixes: string[];
	/** Wide panels lay out two columns of icon rows (used for Industries). */
	variant?: 'wide';
	items: MarketingNavItem[];
	/** Footer link inside the panel, e.g. "All features". */
	all: { label: string; href: string };
}

/** A plain header link. */
export interface MarketingNavLink {
	kind: 'link';
	label: string;
	href: string;
	activePrefixes: string[];
}

export type MarketingNavEntry = MarketingNavMenu | MarketingNavLink;

/**
 * Outline icon per industry slug. Unknown slugs fall back to a neutral glyph,
 * so a newly added industry still renders before it gets its own icon.
 */
const INDUSTRY_ICON: Record<string, IconSvgObject> = {
	'b2b-saas': Layers01Icon,
	agencies: Building03Icon,
	startups: Rocket01Icon,
	'engineering-teams': ComputerTerminal01Icon,
	'operations-teams': CheckListIcon,
	'solo-founders': Idea01Icon,
	freelancers: Pen01Icon,
	'e-commerce': ShoppingCart01Icon,
	'real-estate': Home01Icon,
	'consulting-coaching': Target01Icon,
	'accounting-finance': Calculator01Icon,
	'marketing-teams': Megaphone01Icon,
	'sales-teams': Money01Icon,
	'creators-media': Camera01Icon,
	'legal-compliance': Legal01Icon,
	'recruiting-hr': UserAdd01Icon,
	hospitality: Hotel01Icon,
	'local-business': Store01Icon,
};

export const industryIcon = (slug: string): IconSvgObject => INDUSTRY_ICON[slug] ?? Briefcase01Icon;

/** One line for an industry: its tagline when set, otherwise its summary. */
export const industryTagline = (item: { tagline?: string; summary: string }): string => item.tagline ?? item.summary;

const industryMenuItems = (): MarketingNavItem[] =>
	INDUSTRIES.map((item) => ({
		title: item.name,
		description: industryTagline(item),
		href: `/industries/${item.slug}/`,
		icon: industryIcon(item.slug),
	}));

// Header order: two panels, then plain links. Panels keep to the most used
// pages; everything else is one click away on its index page.
export const MARKETING_NAV: MarketingNavEntry[] = [
	{
		kind: 'menu',
		id: 'features',
		label: 'Features',
		activePrefixes: ['/features/'],
		items: [
			{ title: 'Approval gates', description: 'Review before execution', href: '/features/approval-gates/', icon: ValidationApprovalIcon },
			{ title: 'Reviewable runs', description: 'Evidence for every run', href: '/features/reviewable-runs/', icon: FileCheckIcon },
			{ title: 'Self-hosted control', description: 'Your servers and data', href: '/features/self-hosted-control/', icon: ServerIcon },
			{ title: 'Private workspaces', description: 'Work in the right place', href: '/features/private-workspaces/', icon: FolderLockIcon },
			{ title: 'Employee templates', description: 'A team from day one', href: '/features/employee-templates/', icon: UserGroupIcon },
			{ title: 'Automations', description: 'Rules with review', href: '/docs/automations/', icon: WorkflowIcon },
			{ title: 'Permissions and roles', description: 'Scope each employee', href: '/docs/permissions/', icon: ShieldUserIcon },
			{ title: 'Context and memory', description: 'Reusable working context', href: '/docs/context-and-memory/', icon: BrainIcon },
		],
		all: { label: 'All features', href: '/features/' },
	},
	{
		kind: 'menu',
		id: 'employees',
		label: 'Employees',
		activePrefixes: ['/employees/'],
		items: [
			{ title: 'Engineering', description: 'Code and pull requests', href: '/employees/#engineering', icon: ComputerTerminal01Icon },
			{ title: 'Marketing', description: 'Campaigns and drafts', href: '/employees/#marketing', icon: Megaphone01Icon },
			{ title: 'Research', description: 'Briefs and sources', href: '/employees/#research', icon: Search01Icon },
			{ title: 'Operations', description: 'Recurring checklists', href: '/employees/#operations', icon: CheckListIcon },
			{ title: 'Sales', description: 'Account research', href: '/employees/#sales', icon: Briefcase01Icon },
			{ title: 'Design', description: 'Visual and UX work', href: '/employees/#design', icon: PaintBrush01Icon },
			{ title: 'Product', description: 'Specs and analysis', href: '/employees/#product', icon: ChartEvaluationIcon },
			{ title: 'QA and testing', description: 'Checks before release', href: '/employees/#qa-testing', icon: CheckmarkBadge01Icon },
		],
		all: { label: 'All employees', href: '/employees/' },
	},
	{
		kind: 'menu',
		id: 'industries',
		label: 'Industries',
		activePrefixes: ['/industries/'],
		variant: 'wide',
		items: industryMenuItems(),
		all: { label: 'All industries', href: '/industries/' },
	},
	{ kind: 'link', label: 'Marketplace', href: '/marketplace/', activePrefixes: ['/marketplace/'] },
	{
		kind: 'menu',
		id: 'resources',
		label: 'Resources',
		activePrefixes: ['/docs/', '/blog/', '/research/', '/security/'],
		items: [
			{ title: 'Docs', description: 'Setup and self-hosting', href: '/docs/overview/', icon: BookOpen01Icon },
			{ title: 'Blog', description: 'Guides and engineering notes', href: '/blog/', icon: News01Icon },
			{ title: 'Research', description: 'Notes on approval-first AI work', href: '/research/', icon: Search01Icon },
			{ title: 'Security', description: 'Controls and approval boundaries', href: '/security/', icon: ShieldUserIcon },
		],
		all: { label: 'Self-hosting guide', href: '/docs/self-hosting/' },
	},
];
