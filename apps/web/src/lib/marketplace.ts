/**
 * Marketplace catalog, read from the repository at build time.
 *
 * Every listing comes from source the product already ships: employee template
 * packs under `templates/`, the skills bundled inside them, the integration
 * catalog and planned list the integrations page uses, the MCP presets the MCP
 * reference documents, and the Chrome extensions under `extensions/`. Nothing
 * here is invented: no ratings, install counts or trust tiers.
 *
 * Status is deliberately coarse and honest:
 * - Available: ships in source and has a documented setup path.
 * - Preview: ships in source, but the docs call it unverified or partial.
 * - Planned: on the planned list only; not an available integration.
 *
 * Kept free of `astro:` imports so `node --test` can load it directly.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { INTEGRATION_CATALOG, type IntegrationCatalogEntry } from '@shiba/shared/integration-catalog';
import { CURATED_MCP_VENDORS } from '@shiba/shared/curated-mcp-vendors';
import { plannedTools } from '../data/planned-integrations.ts';
import type { Coat } from './crew.ts';

export const REPO_URL = 'https://github.com/opentoolsorg/shiba';
const APP_URL = 'https://app.tryshiba.dev';

export type MarketplaceType = 'template' | 'plugin' | 'skill' | 'integration' | 'mcp' | 'extension';
export type MarketplaceStatus = 'Available' | 'Preview' | 'Planned';

export interface MarketplaceAction {
	label: string;
	href: string;
	external?: boolean;
}

export interface MarketplaceInstall {
	/** Main call to action, e.g. a dashboard deep link. */
	primary?: MarketplaceAction;
	/** Supporting guide. */
	secondary?: MarketplaceAction;
	/** Ordered steps. `**text**` marks a UI label. */
	steps: string[];
	/** One line shown under the steps, e.g. what installing does not do. */
	note?: string;
	/** For self-hosters: a lead-in and copyable code lines. */
	selfHost?: { lead: string; code: string };
}

export interface MarketplaceDoc {
	title: string;
	/** Entry id in the `marketplaceDocs` content collection. */
	entryId: string;
}

export interface MarketplaceLink {
	slug: string;
	name: string;
}

export interface MarketplaceItem {
	id: string;
	slug: string;
	type: MarketplaceType;
	name: string;
	description: string;
	/** Category slugs; the first is primary. */
	categories: string[];
	status: MarketplaceStatus;
	/** Why the item carries its status, in one sentence. */
	statusNote: string;
	version?: string;
	harness?: string;
	chatLanes?: string[];
	/** Skills a template recommends, linked when the skill has a listing. */
	skills?: MarketplaceLink[];
	plugins?: string[];
	/** Templates that bundle a skill. */
	bundledBy?: MarketplaceLink[];
	deliverables?: string[];
	permissions?: string[];
	endpoint?: string;
	authMethods?: string[];
	vendorDocs?: string;
	source: { path: string; url: string };
	readme: MarketplaceDoc[];
	install: MarketplaceInstall;
	featured: boolean;
	/** Key for the shared integration logo map. */
	logoKey?: string;
	/** Role key of an employee template. `crewCoat` turns it into a crew member. */
	robot?: string;
	/** Plugin packages: what the importer translates and what it refuses. */
	accepts?: { accepted: string[]; rejected: string[] };
	/** Planned listings stay out of the sitemap; they carry no detail beyond a name. */
	noindex: boolean;
}

export interface MarketplaceCategory {
	slug: string;
	label: string;
}

export const TYPE_LABEL: Record<MarketplaceType, string> = {
	template: 'Employee template',
	plugin: 'Plugin package',
	skill: 'Skill',
	integration: 'Integration',
	mcp: 'MCP preset',
	extension: 'Extension',
};

export const TYPE_PLURAL: Record<MarketplaceType, string> = {
	template: 'Employee templates',
	plugin: 'Plugins',
	skill: 'Skills',
	integration: 'Integrations',
	mcp: 'MCP',
	extension: 'Extensions',
};

export const TYPE_ORDER: MarketplaceType[] = ['template', 'plugin', 'skill', 'integration', 'mcp', 'extension'];
export const STATUS_ORDER: MarketplaceStatus[] = ['Available', 'Preview', 'Planned'];

/** Hand-picked for the featured row. Slugs must exist or the build fails. */
const FEATURED_SLUGS = ['coding-coworker', 'product-spec-writer', 'pr-reviewer', 'mcp-github-readonly'];

const CATEGORY_LABEL: Record<string, string> = {
	engineering: 'Engineering',
	product: 'Product',
	ops: 'Operations',
	sales: 'Sales',
	community: 'Community',
	marketing: 'Marketing',
	revenue: 'Revenue',
	design: 'Design',
	pm: 'Project management',
	browser: 'Browser',
	plugins: 'Plugin packages',
};

/** Template categories the product contract lists without role-specific acceptance. */
const PREVIEW_TEMPLATE_CATEGORIES = new Set(['sales', 'product', 'design', 'qa']);

const ROBOT_BY_CATEGORY: Record<string, string> = {
	engineering: 'engineering',
	product: 'product',
	ops: 'operations',
	sales: 'sales',
	design: 'design',
	marketing: 'marketing',
	community: 'shiba',
};

const CREW_ROLES = new Set<string>(['marketing', 'operations', 'research', 'engineering', 'sales', 'support']);

/** The crew member that stands for a role or a category. Roles without their own one get the main Shiba. */
export function crewCoat(role: string | undefined): Coat {
	const id = role === 'ops' ? 'operations' : role;
	return id && CREW_ROLES.has(id) ? (id as Coat) : 'main';
}

const REQUIRED_TEMPLATE_FIELDS = ['id', 'name', 'description', 'categories', 'skills', 'plugins', 'version'] as const;

export function slugify(value: string): string {
	return value
		.toLowerCase()
		.replace(/&/g, ' ')
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');
}

function categorySlug(raw: string): string {
	return CATEGORY_LABEL[raw] ? raw : slugify(raw);
}

/** Walks up from the working directory to the repository root. */
export function findRepoRoot(start = process.cwd()): string {
	let dir = start;
	for (;;) {
		if (existsSync(join(dir, 'templates', 'template.schema.json'))) return dir;
		const parent = dirname(dir);
		if (parent === dir) throw new Error(`Marketplace: could not find the repository root (templates/template.schema.json) above ${start}`);
		dir = parent;
	}
}

function treeUrl(path: string): string {
	return `${REPO_URL}/tree/main/${path}`;
}

function blobUrl(path: string): string {
	return `${REPO_URL}/blob/main/${path}`;
}

function listDirs(path: string): string[] {
	return readdirSync(path, { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name)
		.sort();
}

function frontmatter(source: string): Record<string, string> {
	const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	const fields: Record<string, string> = {};
	if (!match) return fields;
	for (const line of match[1]!.split(/\r?\n/)) {
		const pair = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
		if (pair) fields[pair[1]!] = pair[2]!.trim().replace(/^['"]|['"]$/g, '');
	}
	return fields;
}

interface TemplatePack {
	id: string;
	name: string;
	description: string;
	categories: string[];
	skills: string[];
	plugins: string[];
	version: string;
	harness?: string;
	chat_lanes?: string[];
	expectedDeliverables?: string[];
}

/** Reads and validates every template pack. Throws on the first malformed pack. */
export function readTemplatePacks(root = findRepoRoot()): TemplatePack[] {
	const dir = join(root, 'templates');
	return listDirs(dir).map((folder) => {
		const file = join(dir, folder, 'template.json');
		const where = `templates/${folder}/template.json`;
		if (!existsSync(file)) throw new Error(`Marketplace: ${where} is missing`);
		let data: Record<string, unknown>;
		try {
			data = JSON.parse(readFileSync(file, 'utf8'));
		} catch (error) {
			throw new Error(`Marketplace: ${where} is not valid JSON (${(error as Error).message})`);
		}
		for (const field of REQUIRED_TEMPLATE_FIELDS) {
			if (data[field] === undefined || data[field] === null || data[field] === '') {
				throw new Error(`Marketplace: ${where} is missing required field "${field}"`);
			}
		}
		const pack = data as unknown as TemplatePack;
		if (pack.id !== folder) throw new Error(`Marketplace: ${where} has id "${pack.id}" but lives in folder "${folder}"`);
		if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(pack.id)) throw new Error(`Marketplace: ${where} id "${pack.id}" is not kebab-case`);
		if (!/^\d+\.\d+\.\d+$/.test(pack.version)) throw new Error(`Marketplace: ${where} version "${pack.version}" is not semver`);
		for (const field of ['categories', 'skills', 'plugins'] as const) {
			if (!Array.isArray(pack[field])) throw new Error(`Marketplace: ${where} field "${field}" must be an array`);
		}
		if (pack.categories.filter((c) => c !== 'featured').length === 0) {
			throw new Error(`Marketplace: ${where} needs at least one category besides "featured"`);
		}
		for (const doc of ['INSTRUCTIONS.md', 'getting-started.md']) {
			if (!existsSync(join(dir, folder, doc))) throw new Error(`Marketplace: templates/${folder}/${doc} is missing`);
		}
		return pack;
	});
}

function primaryCategory(pack: TemplatePack): string {
	return pack.categories.find((c) => c !== 'featured')!;
}

function templateItems(packs: TemplatePack[], skillSlugs: Map<string, string>): MarketplaceItem[] {
	return packs.map((pack) => {
		const categories = pack.categories.filter((c) => c !== 'featured').map(categorySlug);
		const primary = primaryCategory(pack);
		const preview = PREVIEW_TEMPLATE_CATEGORIES.has(primary);
		const path = `templates/${pack.id}`;
		return {
			id: pack.id,
			slug: pack.id,
			type: 'template',
			name: pack.name,
			description: pack.description,
			categories,
			status: preview ? 'Preview' : 'Available',
			statusNote: preview
				? `You can add it from the template catalog. We still test ${CATEGORY_LABEL[primary] ?? primary} roles, so treat each result as a first draft.`
				: 'You can add it from the template catalog. It is a starting point, so check its first results.',
			version: pack.version,
			harness: pack.harness,
			chatLanes: pack.chat_lanes,
			skills: pack.skills.map((id) => ({ slug: skillSlugs.get(id) ?? '', name: id })),
			plugins: pack.plugins,
			deliverables: pack.expectedDeliverables,
			source: { path, url: treeUrl(path) },
			readme: [
				{ title: 'Instructions', entryId: `${path}/INSTRUCTIONS` },
				{ title: 'Getting started', entryId: `${path}/getting-started` },
			],
			install: {
				primary: { label: 'Open the template catalog', href: `${APP_URL}/custom-agents/`, external: true },
				secondary: { label: 'Template guide', href: '/docs/templates/' },
				steps: [
					'In your Shiba dashboard, open **Employees → Template catalog**.',
					`Find **${pack.name}** and choose **Review bundle** to read its instructions.`,
					'Choose **Hire** to create the employee from the pack.',
					'Check its model connection, required deliverables and permissions before you launch a task.',
				],
				note: 'Hiring does not connect an account, install app tools or approve a run.',
				selfHost: { lead: 'Self-hosting? The pack ships with your deployment from this folder:', code: `${path}/` },
			},
			featured: pack.categories.includes('featured') || FEATURED_SLUGS.includes(pack.id),
			robot: ROBOT_BY_CATEGORY[primary] ?? 'custom',
			noindex: false,
		};
	});
}

function skillItems(root: string, packs: TemplatePack[]): MarketplaceItem[] {
	const bySkill = new Map<string, { pack: TemplatePack; file: string }[]>();
	for (const pack of packs) {
		const dir = join(root, 'templates', pack.id, 'skills');
		if (!existsSync(dir)) continue;
		for (const folder of listDirs(dir)) {
			const file = join(dir, folder, 'SKILL.md');
			if (!existsSync(file)) continue;
			const list = bySkill.get(folder) ?? [];
			list.push({ pack, file });
			bySkill.set(folder, list);
		}
	}
	return [...bySkill.entries()].map(([id, owners]) => {
		const first = owners[0]!;
		const body = readFileSync(first.file, 'utf8');
		const meta = frontmatter(body);
		const heading = body.match(/^#\s+(.+)$/m)?.[1]?.trim();
		const path = `templates/${first.pack.id}/skills/${id}`;
		const categories = [...new Set(owners.map((o) => categorySlug(primaryCategory(o.pack))))];
		const anyAvailable = owners.some((o) => !PREVIEW_TEMPLATE_CATEGORIES.has(primaryCategory(o.pack)));
		const ownerNames = owners.map((o) => o.pack.name);
		const name = heading || id
			.split('-')
			.map((part, index) => (index === 0 ? part.charAt(0).toUpperCase() + part.slice(1) : part))
			.join(' ');
		return {
			id,
			slug: `skill-${id}`,
			type: 'skill' as const,
			name,
			description: meta.description || `Focused guidance bundled with ${ownerNames.join(' and ')}.`,
			categories,
			status: anyAvailable ? 'Available' : 'Preview',
			statusNote: anyAvailable
				? 'It comes with a template that is available. A skill guides the work. It does not connect an account or approve an action.'
				: 'It comes only with templates that are a preview, so it is a preview too.',
			bundledBy: owners.map((o) => ({ slug: o.pack.id, name: o.pack.name })),
			source: { path: `${path}/SKILL.md`, url: blobUrl(`${path}/SKILL.md`) },
			readme: [{ title: 'Skill instructions', entryId: `${path}/SKILL` }],
			install: {
				primary: { label: 'Open Skills', href: `${APP_URL}/memory/?tab=skills`, external: true },
				secondary: { label: 'Skills guide', href: '/docs/skills/' },
				steps: [
					'In your Shiba dashboard, open **Skills** and choose **New Skill**. In a team workspace, first select **Team instruction skills**. Only an owner or an admin can do this.',
					`Name it **${id}** and paste the skill instructions shown below.`,
					'Review the instructions before you enable the skill.',
				],
				note: `${ownerNames.join(' and ')} ${owners.length === 1 ? 'lists' : 'list'} this skill as a recommendation. Hiring a template does not install the skill body.`,
				selfHost: { lead: 'Self-hosting? The skill file lives here:', code: `${path}/SKILL.md` },
			},
			featured: FEATURED_SLUGS.includes(`skill-${id}`),
			noindex: false,
		};
	});
}

const NATIVE_GUIDE: Record<string, { label: string; href: string }> = {
	github: { label: 'GitHub guide', href: '/docs/github/' },
	linear: { label: 'Linear guide', href: '/docs/linear-agent-session/' },
	slack: { label: 'Slack guide', href: '/docs/slack/' },
	teams: { label: 'Teams setup guide', href: '/docs/teams-setup/' },
	telegram: { label: 'Telegram guide', href: '/docs/telegram/' },
	discord: { label: 'Discord guide', href: '/docs/discord/' },
	mailbox: { label: 'Email guide', href: '/docs/email/' },
	gmail: { label: 'Connections guide', href: '/docs/connections/' },
	external_mcp: { label: 'MCP reference', href: '/docs/mcp/' },
	generic_webhook: { label: 'Signed inbound webhooks', href: '/docs/automation-reference/#signed-inbound-webhooks' },
};

/**
 * The four static package formats the dashboard importer accepts. Facts come
 * from apps/backend/src/agent-package-import.ts and the templates docs page;
 * the translator reads declarative JSON only and never runs package code.
 */
const PLUGIN_FORMATS: Array<{ id: string; name: string; description: string; manifest: string }> = [
	{
		id: 'hermes',
		name: 'Hermes-style package',
		description: 'Static plugin.json with a Hermes extension block. You review the translated instructions and skills. Hooks and commands are reported as unsupported.',
		manifest: 'plugin.json with an extensions["com.nousresearch.hermes"] block',
	},
	{
		id: 'openclaw',
		name: 'OpenClaw-style package',
		description: 'Static openclaw.plugin.json manifest. Translated into an employee bundle draft that you review before anything is created.',
		manifest: 'openclaw.plugin.json, or a plugin.json with an openclaw block',
	},
	{
		id: 'grok',
		name: 'Grok-style package',
		description: 'Static .grok-plugin/plugin.json manifest. Role instructions are imported as text, and remote MCP entries become requirements you configure later.',
		manifest: '.grok-plugin/plugin.json, or a plugin.json with a grok block',
	},
	{
		id: 'chatgpt',
		name: 'ChatGPT-style package',
		description: 'Static .codex-plugin/plugin.json manifest. It reads only the description and the instructions. Package code, scripts and installers never run.',
		manifest: '.codex-plugin/plugin.json, or a plugin.json with a chatgpt block',
	},
];

function pluginItems(): MarketplaceItem[] {
	const path = 'apps/backend/src/agent-package-import.ts';
	const shared = {
		type: 'plugin' as const,
		categories: ['plugins'],
		status: 'Preview' as const,
		statusNote: 'A preview. The import reads the text files, and you review the new employee. It runs no hooks, commands, scripts or installers.',
		source: { path, url: blobUrl(path) },
		readme: [],
		featured: false,
		noindex: false,
	};
	return PLUGIN_FORMATS.map((format) => ({
		...shared,
		id: `plugin-${format.id}`,
		slug: `plugin-${format.id}`,
		name: format.name,
		description: format.description,
		install: {
			primary: { label: 'Open the template catalog', href: `${APP_URL}/custom-agents/`, external: true },
			secondary: { label: 'Template guide', href: '/docs/templates/#static-agent-package-manifests' },
			steps: [
				'In your Shiba dashboard, open **Employees**, then choose **Import**.',
				'Choose **Import agent package manifest**.',
				`Paste the static **plugin.json** (${format.manifest}). Optionally paste a separate **mcp.json** with remote Streamable HTTP entries.`,
				'Choose **Review translated bundle**. Read the report, the exact instructions, the requirements and the warnings.',
				'Check the review box and import. The employee is created archived, its skills stay drafts and nothing is connected.',
			],
			note: 'Uploading an archive is not supported. The paste-only flow sends manifest text to the reviewed preview endpoint; nothing runs.',
		},
		accepts: {
			accepted: [
				'Manifest files named plugin.json, openclaw.plugin.json, .codex-plugin/plugin.json, .claude-plugin/plugin.json, .cursor-plugin/plugin.json or .grok-plugin/plugin.json.',
				'A name and instructions. In place of instructions, up to five skill files of 16,000 characters each.',
				'Remote MCP entries with type streamable-http and a public HTTPS URL, which become requirements only.',
			],
			rejected: [
				'Manifests with no usable instructions, and unknown manifest file names.',
				'stdio or command MCP servers, other transports, and entries without a public HTTPS URL. They are dropped and reported.',
				'Hooks, commands, agents, scripts, lsp and permissions blocks. They are reported as unsupported and never executed.',
				'Secret values, package code, archives and network installers. Nothing is fetched or installed.',
			],
		},
	}));
}

function integrationInstall(entry: IntegrationCatalogEntry, presetSlug: string | undefined): MarketplaceInstall {
	const open: MarketplaceAction = { label: 'Open Integrations', href: `${APP_URL}/settings/?tab=integrations`, external: true };
	if (entry.kind === 'native' || entry.nativeBinding) {
		const guide = NATIVE_GUIDE[entry.nativeBinding ?? ''] ?? { label: 'Connections guide', href: '/docs/connections/' };
		return {
			primary: open,
			secondary: guide,
			steps: [
				`Follow the ${guide.label.replace(/ guide$/, '')} setup steps for your installation.`,
				`In your Shiba dashboard, open **Integrations** and find **${entry.name}**.`,
				'Complete the supported sign-in or setup flow for the account you intend to use.',
				'Grant only the tools and resources the employee needs under **Tool policy**.',
				'Try one small task, and check the result before you rely on it.',
			],
			note: 'Connecting an account does not grant it to every employee or approve any action.',
		};
	}
	if (entry.kind === 'mcp') {
		if (presetSlug) {
			return {
				primary: { label: 'See the MCP preset', href: `/marketplace/${presetSlug}/` },
				secondary: { label: 'MCP reference', href: '/docs/mcp/' },
				steps: [
					`Shiba ships a curated MCP preset for ${entry.name}. Open **Extensions → Connectors → MCP servers** and choose it.`,
					'Connect with one of the authentication methods the preset supports.',
					'Choose **Discover / retry**, review each tool’s effect, then enable only what you need.',
					'Grant each enabled tool to an employee under **Employee tools**.',
				],
				note: 'A preset is a starting configuration. It does not connect an account or approve its tools.',
			};
		}
		return {
			primary: open,
			secondary: { label: 'MCP reference', href: '/docs/mcp/' },
			steps: [
				'Ask your operator to add the server’s exact hostname to `MCP_TRUSTED_HOSTS`.',
				'In your Shiba dashboard, open **MCP → External MCP servers** and create a draft. Enter the HTTPS address of the server (Streamable HTTP).',
				'Connect the account, then choose **Discover / retry** and review each tool’s effect.',
				'Enable only the tools you need and grant them to an employee under **Employee tools**.',
			],
			note: 'A catalog entry is not a connected account. SSE-only and stdio servers are not supported.',
		};
	}
	return {
		primary: open,
		secondary: { label: 'Integration setup guide', href: '/docs/integrations-setup/' },
		steps: [
			'The person who runs Shiba sets up the OpenConnector service and this app.',
			`In your Shiba dashboard, open **Integrations**, and find **${entry.name}**. Read its setup status.`,
			'Complete the supported sign-in flow for the account you intend to use.',
			'Review the employee’s tool permissions and the resources it may access.',
			'Try one small task. Check the result, and each approval, before you rely on it.',
		],
		note: 'A “ready” label means that the sign-in is set up. It does not mean that your account is connected, or that each action works.',
	};
}

/** The catalog says how an app is wired. A visitor reads what it needs first. */
function plainSummary(summary: string): string {
	return summary
		.replace(/^(.+) through the configured connector when the service is available and connected\.$/, 'Use $1 through a connector service that you set up first.')
		.replace('Through the configured connector when the service is available and connected.', 'It needs a connector service that you set up first.');
}

function integrationItems(mcpSlugByCatalogId: Map<string, string>): MarketplaceItem[] {
	return INTEGRATION_CATALOG.map((entry) => {
		const live = entry.status === 'live';
		const path = 'packages/shared/src/integration-catalog.ts';
		return {
			id: entry.id,
			slug: `integration-${entry.id}`,
			type: 'integration' as const,
			name: entry.name,
			description: plainSummary(entry.summary),
			categories: [categorySlug(entry.domain)],
			status: live ? 'Available' : 'Preview',
			statusNote: live
				? 'It is part of Shiba. Connect your account, and test it before you rely on it.'
				: 'It is listed, but not connected. It works only after your installation connects the service.',
			vendorDocs: entry.docsUrl,
			source: { path, url: blobUrl(path) },
			readme: [],
			install: integrationInstall(entry, mcpSlugByCatalogId.get(entry.id)),
			featured: false,
			logoKey: entry.id,
			noindex: false,
		};
	});
}

function plannedItems(): MarketplaceItem[] {
	// A planned name that matches a catalog entry (or one part of a combined
	// entry such as "Google Drive / Docs / Sheets") is already listed above.
	const catalogNames = new Set(
		INTEGRATION_CATALOG.flatMap((entry) => [entry.name, ...entry.name.split(/\s*(?:\/|,|↔)\s*/)]).map((n) => n.trim().toLowerCase()),
	);
	const path = 'apps/web/src/data/planned-integrations.ts';
	return plannedTools
		.filter((tool) => !catalogNames.has(tool.name.toLowerCase()))
		.map((tool) => {
			const id = slugify(tool.name);
			return {
				id,
				slug: `planned-${id}`,
				type: 'integration' as const,
				name: tool.name,
				description: `${tool.name} is on our planned list. You cannot connect it yet, and we promise no date.`,
				categories: [categorySlug(tool.category)],
				status: 'Planned' as const,
				statusNote: 'When it comes, it will still need your setup and your approval.',
				source: { path, url: blobUrl(path) },
				readme: [],
				install: {
					secondary: { label: 'Browse available integrations', href: '/marketplace/?type=integration' },
					steps: [],
					note: 'There is nothing to install yet.',
				},
				featured: false,
				logoKey: tool.name,
				noindex: true,
			};
		});
}

function mcpItems(root: string): MarketplaceItem[] {
	const doc = readFileSync(join(root, 'apps/web/src/content/docs/docs/mcp.md'), 'utf8');
	const path = 'packages/shared/src/curated-mcp-vendors.ts';
	return CURATED_MCP_VENDORS.filter((vendor) => doc.includes(vendor.name.replace(/\s*\(read-only\)$/, ''))).map((vendor) => {
		const catalogId = vendor.catalogId.replace(/-readonly$/, '');
		const domain = INTEGRATION_CATALOG.find((entry) => entry.id === catalogId)?.domain;
		const methods = vendor.connectionMethods.map((m) => (m === 'oauth' ? 'OAuth' : 'Bearer token'));
		const oauth = vendor.connectionMethods.includes('oauth');
		const envName = `MCP_OAUTH_CLIENT_${vendor.catalogId.toUpperCase().replace(/-/g, '_')}`;
		return {
			id: vendor.catalogId,
			slug: `mcp-${vendor.catalogId}`,
			type: 'mcp' as const,
			name: vendor.name,
			description: `Remote MCP preset for ${vendor.name.replace(/\s*\(read-only\)$/, '')}, pinned to ${new URL(vendor.endpoint).host}. Connect with ${methods.map((m) => (m === 'OAuth' ? m : 'a bearer token')).join(' or ')}.`,
			categories: [domain ? categorySlug(domain) : 'ops'],
			status: 'Preview' as const,
			statusNote: vendor.setupNotice,
			endpoint: vendor.endpoint,
			authMethods: methods,
			vendorDocs: vendor.docsUrl,
			source: { path, url: blobUrl(path) },
			readme: [],
			install: {
				primary: { label: 'Open Integrations', href: `${APP_URL}/settings/?tab=integrations`, external: true },
				secondary: { label: 'MCP reference', href: '/docs/mcp/#add-an-owner-reviewed-external-mcp-server' },
				steps: [
					`In your Shiba dashboard, open **Extensions → Connectors → MCP servers** and choose **${vendor.name}**.`,
					oauth
						? 'Connect with OAuth, or use the encrypted bearer form when the preset offers it. Never paste a credential into chat.'
						: 'Submit a restricted, read-only token through the encrypted bearer form. Never paste a credential into chat.',
					'Choose **Discover / retry** and review each tool as read-only or “may mutate”. Tools start disabled.',
					'Enable only the tools you need and grant them to an employee under **Employee tools**.',
				],
				note: 'Calls that may change data wait for your approval of the exact arguments.',
				selfHost: oauth
					? {
							lead: 'Self-hosting with OAuth? Set the key and the client variable below. Then give the callback address to the vendor:',
							code: `MODEL_CREDENTIAL_KEY\n${envName}\nhttps://<worker-host>/api/v1/mcp/oauth/callback`,
						}
					: undefined,
			},
			featured: FEATURED_SLUGS.includes(`mcp-${vendor.catalogId}`),
			logoKey: catalogId,
			noindex: false,
		};
	});
}

function extensionItems(root: string): MarketplaceItem[] {
	const dir = join(root, 'extensions');
	return listDirs(dir)
		.filter((folder) => existsSync(join(dir, folder, 'manifest.json')))
		.map((folder) => {
			const manifest = JSON.parse(readFileSync(join(dir, folder, 'manifest.json'), 'utf8')) as {
				name: string;
				description: string;
				version: string;
				permissions?: string[];
			};
			const path = `extensions/${folder}`;
			const needsOrigin = existsSync(join(dir, folder, 'options.html'));
			return {
				id: folder,
				slug: `extension-${folder}`,
				type: 'extension' as const,
				name: manifest.name,
				description: manifest.description,
				categories: ['browser'],
				status: 'Preview' as const,
				statusNote: 'An unpacked development extension. There is no Chrome Web Store release; you load the folder by hand.',
				version: manifest.version,
				permissions: manifest.permissions,
				source: { path, url: treeUrl(path) },
				readme: existsSync(join(dir, folder, 'README.md')) ? [{ title: 'README', entryId: `${path}/README` }] : [],
				install: {
					primary: { label: 'View the source', href: treeUrl(path), external: true },
					steps: [
						'Clone the Shiba repository.',
						'Run `node scripts/build-extensions.ts` from the repository root.',
						'Open `chrome://extensions` and turn on **Developer mode**.',
						`Choose **Load unpacked** and pick the \`${path}\` folder.`,
						folder === 'chrome-sidepanel-browser'
							? 'Open your Shiba dashboard in the same Chrome profile and use browser lookup in Chat.'
							: needsOrigin
								? 'Open the extension’s options and set your dashboard origin.'
								: 'Pin the extension and open it from the toolbar.',
					],
					selfHost: { lead: 'Get the folder:', code: `git clone ${REPO_URL}.git\ncd shiba\nnode scripts/build-extensions.ts\ncd ${path}` },
				},
				featured: FEATURED_SLUGS.includes(`extension-${folder}`),
				noindex: false,
			};
		});
}

export interface MarketplaceCatalog {
	items: MarketplaceItem[];
	categories: MarketplaceCategory[];
	featured: MarketplaceItem[];
	builtOn: string;
}

const cached = new Map<string, MarketplaceCatalog>();

/** Loads every listing once per build. */
export function loadMarketplace(root = findRepoRoot()): MarketplaceCatalog {
	const hit = cached.get(root);
	if (hit) return hit;
	const packs = readTemplatePacks(root);
	const skills = skillItems(root, packs);
	const skillSlugs = new Map(skills.map((s) => [s.id, s.slug]));
	const mcp = mcpItems(root);
	const mcpSlugByCatalogId = new Map(mcp.map((m) => [m.id.replace(/-readonly$/, ''), m.slug]));
	const items = [
		...templateItems(packs, skillSlugs),
		...skills,
		...integrationItems(mcpSlugByCatalogId),
		...plannedItems(),
		...pluginItems(),
		...mcp,
		...extensionItems(root),
	].sort(byName);

	const seen = new Set<string>();
	for (const item of items) {
		if (seen.has(item.slug)) throw new Error(`Marketplace: duplicate slug "${item.slug}"`);
		seen.add(item.slug);
	}
	const featured = FEATURED_SLUGS.map((slug) => {
		const item = items.find((i) => i.slug === slug);
		if (!item) throw new Error(`Marketplace: featured slug "${slug}" has no listing`);
		return item;
	});

	const slugs = new Set(items.flatMap((i) => i.categories));
	const labelFor = (slug: string) =>
		CATEGORY_LABEL[slug] ?? plannedTools.find((t) => slugify(t.category) === slug)?.category ?? slug;
	const categories = [...slugs].map((slug) => ({ slug, label: labelFor(slug) }));

	const catalog = { items, categories, featured, builtOn: new Date().toISOString().slice(0, 10) };
	cached.set(root, catalog);
	return catalog;
}

export function byName(a: { name: string }, b: { name: string }): number {
	return a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
}

export function categoryLabel(catalog: MarketplaceCatalog, slug: string): string {
	return catalog.categories.find((c) => c.slug === slug)?.label ?? slug;
}

export function itemsInCategory(catalog: MarketplaceCatalog, slug: string): MarketplaceItem[] {
	return catalog.items.filter((item) => item.categories.includes(slug));
}

/** Categories by listing count, largest first; ties by label. */
export function categoriesByCount(catalog: MarketplaceCatalog): Array<MarketplaceCategory & { count: number }> {
	return catalog.categories
		.map((c) => ({ ...c, count: itemsInCategory(catalog, c.slug).length }))
		.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/** Escapes text, then turns `**label**` into <strong> and `code` into <code>. */
export function inlineMarkup(text: string): string {
	return text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
		.replace(/`(.+?)`/g, '<code>$1</code>');
}

export function formatBuildDate(iso: string): string {
	return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
}
