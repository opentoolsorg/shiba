import { defineConfig, passthroughImageService } from 'astro/config';
import nimbus, { defineConfig as defineNimbusConfig } from '@cloudflare/nimbus-docs';
import { tableScroll } from '@cloudflare/nimbus-docs/markdown';
import tailwindcss from '@tailwindcss/vite';
import autoprefixer from 'autoprefixer';

const nimbusConfig = defineNimbusConfig({
  site: 'https://tryshiba.dev',
  title: 'Shiba AI employee workspace',
  description: 'The workspace for your AI employees.',
  github: 'https://github.com/opentoolsorg/shiba',
  editPattern: 'https://github.com/opentoolsorg/shiba/blob/main/apps/web/{path}',
  api: [{ collection: 'api', spec: '../backend/src/v1/openapi.json' }],
	// The top level is the row of tabs in the docs bar. The sidebar shows the groups of the open tab.
	sidebar: { items: [
		{ label: 'Guides', items: [
			{ label: 'Get started', items: [
				{ label: 'AI employees at a glance', link: '/docs/overview/' },
				{ label: 'Give your first task', link: '/docs/getting-started/' },
			] },
			{ label: 'Employees and work', items: [
				{ label: 'AI employees', link: '/docs/employees/' },
				{ label: 'Jobs', link: '/docs/jobs/' },
				{ label: 'Employee goals', link: '/docs/employee-goals/' },
				{ label: 'Employee templates', link: '/docs/templates/' },
				{ label: 'Threads & results', link: '/docs/dashboard/' },
				{ label: 'Files & revisions', link: '/docs/artifacts/' },
				{ label: 'Hosted pages', link: '/docs/hosted-pages/' },
				{ label: 'Context & memory', link: '/docs/context-and-memory/' },
				{ label: 'Workspace behaviour & brand', link: '/docs/workspace-behaviour/' },
				{ label: 'Skills', link: '/docs/skills/' },
				{ label: 'Skills marketplace', link: '/docs/skills-marketplace/' },
				{ label: 'Automations', link: '/docs/automations/' },
				{ label: 'Routines & reminders', link: '/docs/routines-and-reminders/' },
			] },
			{ label: 'Control and teamwork', items: [
				{ label: 'Approvals', link: '/docs/approval-gates/' },
				{ label: 'Permissions & roles', link: '/docs/permissions/' },
				{ label: 'Review changes', link: '/docs/review/' },
				{ label: 'Review and sign off work', link: '/docs/work-review/' },
				{ label: 'Work with your team', link: '/docs/team-workspaces/' },
				{ label: 'Team rooms and messages', link: '/docs/collaboration/' },
				{ label: 'Check-ins & weekly digest', link: '/docs/check-ins/' },
			] },
			{ label: 'Help', items: [
				{ label: 'Settings', link: '/docs/settings/' },
				{ label: 'Common questions', link: '/docs/troubleshooting/' },
				{ label: 'Costs', link: '/docs/costs/' },
				{ label: 'Product status', link: '/docs/product-status/' },
			] },
		] },
		{ label: 'Connections', items: [
			{ label: 'Connections', items: [
				{ label: 'Connections & tools', link: '/docs/connections/' },
				{ label: 'Custom APIs', link: '/docs/custom-apis/' },
				{ label: 'GitHub', link: '/docs/github/' },
				{ label: 'Slack', link: '/docs/slack/' },
				{ label: 'Linear', link: '/docs/linear-agent-session/' },
				{ label: 'Telegram', link: '/docs/telegram/' },
				{ label: 'Discord', link: '/docs/discord/' },
				{ label: 'Chat commands', link: '/docs/chat-commands/' },
				{ label: 'Browser live view', link: '/docs/browser/' },
				{ label: 'Cloud computer', link: '/docs/computer/' },
				{ label: 'Email', link: '/docs/email/' },
				{ label: 'Your computers', link: '/docs/remote-access/' },
				{ label: 'Desktop app', link: '/docs/desktop/' },
			] },
		] },
		{ label: 'Self-hosting', items: [
			{ label: 'Set up a workspace', items: [
				{ label: 'Self-host Shiba', link: '/docs/self-hosting/' },
				{ label: 'Setup walkthrough', link: '/docs/onboarding/' },
				{ label: 'Deployment', link: '/docs/deployment/' },
				{ label: 'Configuration', link: '/docs/configuration/' },
				{ label: 'Single sign-on', link: '/docs/single-sign-on/' },
				{ label: 'Security & privacy', link: '/docs/security/' },
				{ label: 'Readiness checklist', link: '/docs/readiness/' },
				{ label: 'Computer setup', link: '/docs/remote-access-setup/' },
				{ label: 'GitHub setup', link: '/docs/github-setup/' },
				{ label: 'Slack setup', link: '/docs/slack-setup/' },
				{ label: 'Put an employee in Slack', link: '/docs/slack-employees/' },
				{ label: 'Linear setup', link: '/docs/linear-setup/' },
				{ label: 'Telegram setup', link: '/docs/telegram-setup/' },
				{ label: 'Discord setup', link: '/docs/discord-setup/' },
				{ label: 'Teams setup', link: '/docs/teams-setup/' },
				{ label: 'Runtime costs & limits', link: '/docs/runtime-limits/' },
			] },
		] },
		{ label: 'Developers', items: [
			{ label: 'Developer reference', items: [
				{ label: 'API reference', link: '/docs/api/' },
				{ label: 'TypeScript SDK', link: '/docs/sdk/' },
				{ label: 'Task settings', link: '/docs/task-settings/' },
				{ label: 'Automation reference', link: '/docs/automation-reference/' },
				{ label: 'Review reference', link: '/docs/review-reference/' },
				{ label: 'Local development', link: '/docs/local-development/' },
				{ label: 'Architecture', link: '/docs/architecture/' },
				{ label: 'Harnesses', link: '/docs/claude-code/' },
				{ label: 'Claude Code', link: '/docs/agents/claude-code/' },
				{ label: 'Codex', link: '/docs/agents/codex/' },
				{ label: 'OpenCode', link: '/docs/agents/opencode/' },
				{ label: 'Shiba agent', link: '/docs/agents/shiba-agent/' },
				{ label: 'MCP clients', link: '/docs/mcp/' },
				{ label: 'HTTP triggers', link: '/docs/triggers/' },
				{ label: 'Swarm desk', link: '/docs/swarm-desk/' },
				{ label: 'Sandbox providers', link: '/docs/sandbox-providers/' },
				{ label: 'Custom sandbox provider', link: '/docs/sandbox-custom-provider/' },
				{ label: 'Contributing', link: '/docs/contributing/' },
				{ label: 'Model authentication', link: '/docs/model-auth/' },
			] },
		] },
	] },
});

// Static site built to dist/ then merged into public/ (see scripts/assemble-public.ts).
// Static output is Astro's default; no adapter, no SSR.
export default defineConfig({
	site: 'https://tryshiba.dev',
	srcDir: './src',
	vite: { plugins: [tailwindcss()], css: { postcss: { plugins: [autoprefixer()] } } },
	outDir: 'dist',
	output: 'static',
	// sharp's native dep is unavailable in CI; marketing images ship as authored.
	image: { service: passthroughImageService() },
	// Marketing pages have no ClientRouter, so without this a click on a
	// same-site link starts the whole page load from nothing. Prefetch on hover
	// lets the next page arrive before the click finishes.
	prefetch: { prefetchAll: true, defaultStrategy: 'hover' },
	redirects: {
		'/welcome': '/docs/overview/',
		'/integrations': '/marketplace/?type=integration',
		'/blog/ai-employees-for-small-teams': '/blog/start-with-your-first-ai-employee/',
		'/blog/harness-and-model-choices': '/blog/what-is-an-agent-harness/',
		'/blog/the-agent-loop-and-the-human-checkpoint': '/blog/human-in-the-loop-patterns/',
		'/docs/launch': '/docs/self-hosting/',
		'/docs/workspace-ready': '/docs/onboarding/',
		'/docs/implementation-status': '/docs/architecture/',
		'/docs/sandbox-cheapest-provider': '/docs/sandbox-providers/',
		'/docs/waitlist': '/docs/',
	},
	integrations: [
        nimbus(nimbusConfig, {
			markdown: { hastPlugins: [tableScroll()] },
			sitemap: {
				serialize: (item) => {
					// App and category pages can be noindex. src/pages/sitemap.xml.ts knows their state and lists the ready ones.
					const pathname = new URL(item.url).pathname;
					if (pathname === '/mascot-preview/' || pathname.startsWith('/blog/category/') || pathname.startsWith('/marketplace/category/') || pathname.startsWith('/marketplace/planned-') || /^\/connectors\/[^/]+\//.test(pathname) || (pathname.startsWith('/reference/api/') && pathname !== '/reference/api/')) return undefined;
					return item;
				},
			},
		}),
	],
});
