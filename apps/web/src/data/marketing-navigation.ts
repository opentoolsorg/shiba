import {
	BrainIcon,
	ComputerTerminal01Icon,
	ConnectIcon,
	CheckListIcon,
	CheckmarkBadge01Icon,
	ChartEvaluationIcon,
	Briefcase01Icon,
	FileCheckIcon,
	FolderLockIcon,
	Megaphone01Icon,
	PaintBrush01Icon,
	Search01Icon,
	ServerIcon,
	ShieldUserIcon,
	UserGroupIcon,
	ValidationApprovalIcon,
	WorkflowIcon,
} from '@hugeicons/core-free-icons';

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
	{ kind: 'link', label: 'Industries', href: '/industries/', activePrefixes: ['/industries/'] },
	{ kind: 'link', label: 'Marketplace', href: '/marketplace/', activePrefixes: ['/marketplace/'] },
	{ kind: 'link', label: 'Integrations', href: '/integrations/', activePrefixes: ['/integrations/'] },
	{ kind: 'link', label: 'Pricing', href: '/pricing/', activePrefixes: ['/pricing/'] },
	{ kind: 'link', label: 'Docs', href: '/docs/overview/', activePrefixes: ['/docs/'] },
	{ kind: 'link', label: 'Blog', href: '/blog/', activePrefixes: ['/blog/'] },
];
