export type IconSvgObject = readonly (readonly [
	string,
	{ readonly [key: string]: string | number },
])[];

import {
	BookOpen01Icon,
	BrainIcon,
	Briefcase01Icon,
	BrowserIcon,
	Building03Icon,
	ChartEvaluationIcon,
	CheckListIcon,
	CheckmarkBadge01Icon,
	CloudIcon,
	CodeIcon,
	ComputerTerminal01Icon,
	ConnectIcon,
	DiscordIcon,
	File01Icon,
	FileCheckIcon,
	FolderLockIcon,
	GithubIcon,
	LibraryIcon,
	Mail01Icon,
	McpServerIcon,
	Megaphone01Icon,
	PaintBrush01Icon,
	PlugIcon,
	QuestionIcon,
	Robot01Icon,
	Rocket01Icon,
	Search01Icon,
	SecurityCheckIcon,
	ServerIcon,
	Settings02Icon,
	ShieldUserIcon,
	SlackIcon,
	TelegramIcon,
	UserGroupIcon,
	ValidationApprovalIcon,
	WorkflowIcon,
} from '@hugeicons/core-free-icons';

export interface MarketingNavItem {
	title: string;
	description: string;
	href: string;
	icon: IconSvgObject;
}

export interface MarketingNavGroup {
	title: string;
	items: MarketingNavItem[];
}

export interface MarketingNavMenu {
	id: string;
	label: string;
	activePrefixes: string[];
	groups: MarketingNavGroup[];
	stage?: boolean;
}

export const MARKETING_NAV_MENUS: MarketingNavMenu[] = [
	{
		id: 'features',
		label: 'Features',
		activePrefixes: ['/features/'],
		stage: true,
		groups: [
			{
				title: 'Control',
				items: [
					{
						title: 'Approval gates',
						description: 'Review before execution',
						href: '/features/approval-gates/',
						icon: ValidationApprovalIcon,
					},
					{
						title: 'Reviewable runs',
						description: 'Evidence, not vibes',
						href: '/features/reviewable-runs/',
						icon: FileCheckIcon,
					},
					{
						title: 'Permissions & roles',
						description: 'Scope each employee',
						href: '/docs/permissions/',
						icon: ShieldUserIcon,
					},
					{
						title: 'Automations',
						description: 'Rules with review',
						href: '/docs/automations/',
						icon: WorkflowIcon,
					},
				],
			},
			{
				title: 'Ownership',
				items: [
					{
						title: 'Self-hosted control',
						description: 'Your servers and data',
						href: '/features/self-hosted-control/',
						icon: ServerIcon,
					},
					{
						title: 'Private workspaces',
						description: 'Work in the right place',
						href: '/features/private-workspaces/',
						icon: FolderLockIcon,
					},
					{
						title: 'Security & privacy',
						description: 'Controls and boundaries',
						href: '/docs/security/',
						icon: SecurityCheckIcon,
					},
					{
						title: 'Costs',
						description: 'Understand usage',
						href: '/docs/costs/',
						icon: ChartEvaluationIcon,
					},
				],
			},
			{
				title: 'Team system',
				items: [
					{
						title: 'Employee templates',
						description: 'A team from day one',
						href: '/features/employee-templates/',
						icon: UserGroupIcon,
					},
					{
						title: 'AI employees',
						description: 'Roles with clear jobs',
						href: '/employees/',
						icon: Robot01Icon,
					},
					{
						title: 'Context & memory',
						description: 'Reusable working context',
						href: '/docs/context-and-memory/',
						icon: BrainIcon,
					},
					{
						title: 'Skills',
						description: 'Reusable instructions',
						href: '/docs/skills/',
						icon: BookOpen01Icon,
					},
				],
			},
			{
				title: 'Tools',
				items: [
					{
						title: 'Integration catalog',
						description: 'Tools with boundaries',
						href: '/features/integration-catalog/',
						icon: PlugIcon,
					},
					{
						title: 'Integrations',
						description: 'Catalogs and setup paths',
						href: '/integrations/',
						icon: ConnectIcon,
					},
					{
						title: 'Connections & tools',
						description: 'How tools connect',
						href: '/docs/connections/',
						icon: McpServerIcon,
					},
					{
						title: 'MCP clients',
						description: 'Model Context Protocol',
						href: '/docs/mcp/',
						icon: BrowserIcon,
					},
				],
			},
		],
	},
	{
		id: 'employees',
		label: 'Employees',
		activePrefixes: ['/employees/'],
		groups: [
			{
				title: 'Core employees',
				items: [
					{
						title: 'Marketing',
						description: 'Campaigns and content',
						href: '/employees/#marketing',
						icon: Megaphone01Icon,
					},
					{
						title: 'Engineering',
						description: 'Code, review, and fixes',
						href: '/employees/#engineering',
						icon: ComputerTerminal01Icon,
					},
					{
						title: 'Research',
						description: 'Sources and synthesis',
						href: '/employees/#research',
						icon: Search01Icon,
					},
					{
						title: 'Operations',
						description: 'Runbooks and handoffs',
						href: '/employees/#operations',
						icon: CheckListIcon,
					},
				],
			},
			{
				title: 'Additional roles',
				items: [
					{
						title: 'Sales',
						description: 'Account briefs and outreach',
						href: '/employees/#sales',
						icon: Briefcase01Icon,
					},
					{
						title: 'Design',
						description: 'Interface and asset support',
						href: '/employees/#design',
						icon: PaintBrush01Icon,
					},
					{
						title: 'Product',
						description: 'Specs and prioritization',
						href: '/employees/#product',
						icon: ChartEvaluationIcon,
					},
					{
						title: 'QA & testing',
						description: 'Verification plans',
						href: '/employees/#qa-testing',
						icon: CheckmarkBadge01Icon,
					},
				],
			},
		],
	},
	{
		id: 'industries',
		label: 'Industries',
		activePrefixes: ['/industries/'],
		groups: [
			{
				title: 'Teams',
				items: [
					{
						title: 'B2B SaaS',
						description: 'Controlled product work',
						href: '/industries/b2b-saas/',
						icon: CloudIcon,
					},
					{
						title: 'Agencies',
						description: 'Client work with review',
						href: '/industries/agencies/',
						icon: Building03Icon,
					},
					{
						title: 'Startups',
						description: 'Small teams, more coverage',
						href: '/industries/startups/',
						icon: Rocket01Icon,
					},
				],
			},
			{
				title: 'Operators',
				items: [
					{
						title: 'Engineering teams',
						description: 'Reviewable implementation',
						href: '/industries/engineering-teams/',
						icon: CodeIcon,
					},
					{
						title: 'Operations teams',
						description: 'Repeatable back office',
						href: '/industries/operations-teams/',
						icon: Settings02Icon,
					},
					{
						title: 'Solo founders',
						description: 'A supervised bench',
						href: '/industries/solo-founders/',
						icon: UserGroupIcon,
					},
				],
			},
		],
	},
	{
		id: 'integrations',
		label: 'Integrations',
		activePrefixes: ['/integrations/'],
		groups: [
			{
				title: 'Workspace apps',
				items: [
					{
						title: 'GitHub',
						description: 'Repositories and reviews',
						href: '/docs/github/',
						icon: GithubIcon,
					},
					{
						title: 'Slack',
						description: 'Team notifications',
						href: '/docs/slack/',
						icon: SlackIcon,
					},
					{
						title: 'Telegram',
						description: 'Operator messages',
						href: '/docs/telegram/',
						icon: TelegramIcon,
					},
					{
						title: 'Discord',
						description: 'Community workflows',
						href: '/docs/discord/',
						icon: DiscordIcon,
					},
				],
			},
			{
				title: 'Catalog',
				items: [
					{
						title: 'Employee templates',
						description: 'Reviewed role briefs',
						href: '/integrations/#marketplace-employee-templates',
						icon: BookOpen01Icon,
					},
					{
						title: 'Plugin packages',
						description: 'Static manifest imports',
						href: '/integrations/#marketplace-plugin-packages',
						icon: LibraryIcon,
					},
					{
						title: 'App catalog',
						description: 'Available app entries',
						href: '/integrations/#app-catalog',
						icon: PlugIcon,
					},
					{
						title: 'MCP presets',
						description: 'Curated server templates',
						href: '/integrations/#mcp-presets',
						icon: McpServerIcon,
					},
					{
						title: 'Skill templates',
						description: 'Reusable instructions',
						href: '/integrations/#skill-templates',
						icon: BookOpen01Icon,
					},
					{
						title: 'Memory sources',
						description: 'Facts and private context',
						href: '/integrations/#marketplace-memory-sources',
						icon: BrainIcon,
					},
					{
						title: 'Planned tools',
						description: 'Directory roadmap',
						href: '/integrations/#directory',
						icon: LibraryIcon,
					},
				],
			},
			{
				title: 'Tooling',
				items: [
					{
						title: 'Connections & tools',
						description: 'Authentication model',
						href: '/docs/connections/',
						icon: ConnectIcon,
					},
					{
						title: 'MCP clients',
						description: 'Expose tools safely',
						href: '/docs/mcp/',
						icon: BrowserIcon,
					},
					{
						title: 'Browser use',
						description: 'Supervised web work',
						href: '/docs/browser/',
						icon: BrowserIcon,
					},
					{
						title: 'Email',
						description: 'Inbox-bound workflows',
						href: '/docs/email/',
						icon: Mail01Icon,
					},
				],
			},
		],
	},
	{
		id: 'resources',
		label: 'Resources',
		activePrefixes: ['/docs/', '/research/', '/blog/', '/why-shiba/', '/about/', '/pricing/', '/licensing/', '/security/', '/compare/'],
		groups: [
			{
				title: 'Learn',
				items: [
					{
						title: 'Overview',
						description: 'Start with the model',
						href: '/docs/overview/',
						icon: BookOpen01Icon,
					},
					{
						title: 'Getting started',
						description: 'First installation path',
						href: '/docs/getting-started/',
						icon: Rocket01Icon,
					},
					{
						title: 'Employees guide',
						description: 'Roles and templates',
						href: '/docs/employees/',
						icon: Robot01Icon,
					},
					{
						title: 'Approval gates',
						description: 'Human review mechanics',
						href: '/docs/approval-gates/',
						icon: ValidationApprovalIcon,
					},
				],
			},
			{
				title: 'Operate',
				items: [
					{
						title: 'Self-hosting',
						description: 'Run your installation',
						href: '/docs/self-hosting/',
						icon: ServerIcon,
					},
					{
						title: 'Configuration',
						description: 'Environment and setup',
						href: '/docs/configuration/',
						icon: Settings02Icon,
					},
					{
						title: 'Security & privacy',
						description: 'Controls and boundaries',
						href: '/docs/security/',
						icon: SecurityCheckIcon,
					},
					{
						title: 'Costs',
						description: 'Usage and hosting costs',
						href: '/docs/costs/',
						icon: ChartEvaluationIcon,
					},
				],
			},
			{
				title: 'Reference',
				items: [
					{
						title: 'API guide',
						description: 'Curated API overview',
						href: '/docs/api/',
						icon: CodeIcon,
					},
					{
						title: 'Architecture',
						description: 'System design',
						href: '/docs/architecture/',
						icon: BrainIcon,
					},
					{
						title: 'Product status',
						description: 'What is verified',
						href: '/docs/product-status/',
						icon: File01Icon,
					},
					{
						title: 'Troubleshooting',
						description: 'Common failure recovery',
						href: '/docs/troubleshooting/',
						icon: QuestionIcon,
					},
				],
			},
			{
				title: 'Company',
				items: [
					{
						title: 'Research',
						description: 'Guides and analysis',
						href: '/research/',
						icon: Search01Icon,
					},
					{ title: 'Blog', description: 'Build notes', href: '/blog/', icon: File01Icon },
					{
						title: 'Why Shiba',
						description: 'The product thesis',
						href: '/why-shiba/',
						icon: Robot01Icon,
					},
					{
						title: 'Pricing',
						description: 'Self-host and license paths',
						href: '/pricing/',
						icon: ChartEvaluationIcon,
					},
					{
						title: 'Licensing',
						description: 'AGPL and commercial rights',
						href: '/licensing/',
						icon: File01Icon,
					},
					{
						title: 'Security',
						description: 'Approval and key boundaries',
						href: '/security/',
						icon: SecurityCheckIcon,
					},
					{
						title: 'Compare Viktor',
						description: 'Operating model differences',
						href: '/compare/viktor/',
						icon: ValidationApprovalIcon,
					},
					{
						title: 'About',
						description: 'Goals and milestones',
						href: '/about/',
						icon: UserGroupIcon,
					},
				],
			},
		],
	},
];
