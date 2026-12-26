import type { Coat, CrewState } from '../lib/crew';
import { CREW } from './crew';

/** Everything that the home page says about its made-up example jobs, its settings demo and its questions. */

export const crewName = (coat: Coat): string => CREW.find((c) => c.id === coat)?.name ?? 'Shiba';

export type JobResult =
	| { kind: 'lines'; lines: [name: string, text: string][] }
	| { kind: 'bars'; bars: { name: string; value: string; share: number; best?: boolean }[] }
	| { kind: 'diff'; diff: [mark: ' ' | '-' | '+', code: string][] };
export interface ExampleJob {
	id: Exclude<Coat, 'main' | 'support'>;
	job: string;
	ask: string;
	says: string;
	file: string;
	result: JobResult;
	note?: { tag: string; good?: boolean; text: string };
}
export const EXAMPLE_JOBS: ExampleJob[] = [
	{
		id: 'marketing', job: 'Draft a launch', ask: 'Turn our launch brief into a landing page draft and two social posts.',
		says: 'Three drafts are ready. One claim has no proof in the brief, so I marked it.', file: 'Launch drafts',
		result: { kind: 'lines', lines: [
			['Page', 'Shirts that last ten summers. Made in small batches, repaired for free.'],
			['Post 1', 'We repair every shirt we sell. Here is how to send yours back.'],
			['Post 2', 'The new linen is here. Forty shirts, four colours.'],
		] },
		note: { tag: 'Check', text: '“Ten summers” is not in the brief' },
	},
	{
		id: 'operations', job: 'Check a store launch', ask: 'Compare this product export with the launch checklist. Flag the gaps.',
		says: 'Three products are not ready. I drafted a fix for each one.', file: 'Launch gaps',
		result: { kind: 'lines', lines: [
			['LINEN-04', 'No care instructions. Hold this listing.'],
			['WOOL-11', 'The size chart is missing XL. Draft row added.'],
			['TOTE-02', 'The photo shows the old handle.'],
		] },
	},
	{
		id: 'research', job: 'Compare suppliers', ask: 'Compare these three suppliers with the price sheets I gave you.',
		says: 'Only B is inside your 14 days. Its minimum order is not in the sheet.', file: 'Delivery time, in days',
		result: { kind: 'bars', bars: [
			{ name: 'Supplier A', value: '21 days', share: 100 },
			{ name: 'Supplier B', value: '12 days', share: 57, best: true },
			{ name: 'Supplier C', value: '18 days', share: 86 },
		] },
		note: { tag: 'Open', text: 'Ask B for its minimum order' },
	},
	{
		id: 'engineering', job: 'Fix a small bug', ask: 'The settings page loses an unsaved draft on refresh. Propose a small fix.',
		says: 'I found the cause and added a test. A pull request is your decision.', file: 'Code change',
		result: { kind: 'diff', diff: [
			[' ', 'function SettingsForm() {'],
			['-', '  const [draft, setDraft] = useState("");'],
			['+', '  const [draft, setDraft] = useSavedDraft();'],
			[' ', '}'],
		] },
		note: { tag: 'Test', good: true, text: 'The draft survives a refresh' },
	},
	{
		id: 'sales', job: 'Follow up quotes', ask: 'Draft a short follow-up for each quote that had no answer this week.',
		says: 'Two drafts are ready. I did not send them.', file: 'Follow-up drafts',
		result: { kind: 'lines', lines: [
			['Garden studio', 'Hello, did you have time to look at the two options? I can hold the date until Friday.'],
			['Shop sign', 'Hello, the smaller sign fits your budget. Is that useful?'],
		] },
	},
];

export const MOODS: { state: CrewState; label: string; text: string }[] = [
	{ state: 'idle', label: 'Ready', text: 'White light. It has nothing to do, so give it a job.' },
	{ state: 'thinking', label: 'Working', text: 'Blue light. It is writing a plan or doing the work.' },
	{ state: 'asking', label: 'Needs you', text: 'Amber light. It holds up a plan and waits for your yes.' },
	{ state: 'done', label: 'Done', text: 'Green light. The work is back for your check.' },
	{ state: 'love', label: 'Petted', text: 'Pink light. Press the Shiba above to pet it.' },
];

export type ToolLevel = 'Ask' | 'Auto' | 'Off';
/** The same levels and defaults as Tool policy. See docs/approval-gates. */
export const TOOL_LEVELS: { name: string; text: string; level: ToolLevel; lines: Partial<Record<ToolLevel, string>> }[] = [
	{ name: 'Look things up', text: 'Search and read the files that you share', level: 'Auto', lines: { Ask: 'I will ask you before I look something up.', Auto: 'I will look things up by myself.', Off: 'I will not look anything up.' } },
	{ name: 'Ask another employee', text: 'Hand a part of the job to a teammate', level: 'Auto', lines: { Ask: 'I will ask you before I hand work to a teammate.', Auto: 'I will share work with a teammate when it helps.', Off: 'I will do the whole job alone.' } },
	{ name: 'Use connected apps', text: 'Ask is the default. On Auto, held kinds still ask first.', level: 'Ask', lines: { Ask: 'I will ask you before each action in an app.', Auto: 'I can run eligible app actions; held kinds still ask first.', Off: 'I will not use your apps.' } },
	{ name: 'Send email from Shiba, start a run', text: 'These never happen without your yes', level: 'Ask', lines: { Ask: 'I will always ask you first.', Off: 'I will not do these at all.' } },
];

/** The page and the FAQ schema both read this list, so they always match. */
export const HOME_FAQ: { q: string; a: string; link?: { href: string; label: string } }[] = [
	{ q: 'What is Shiba?', a: 'Shiba is an open-source workspace for AI employees. You give one a job, check its plan, and say yes. Then you review what it returns.', link: { href: '/docs/overview/', label: 'AI employees at a glance' } },
	{ q: 'How is this different from a chat assistant?', a: 'A chat assistant answers you in the chat. A Shiba employee works in a file workspace or a code repository. It returns drafts, files or code changes, with a record of what it did.' },
	{ q: 'Does everything ask me first?', a: 'Runs and email from Shiba always ask. Connected-app actions start on Ask. If an authorized person explicitly enables Auto (a workspace owner or admin in a team), eligible app actions may run without asking; refunds, deletes and other held kinds still ask by default. Looking things up can happen without a question.', link: { href: '/docs/approval-gates/', label: 'How approvals work' } },
	{ q: 'What happens before I approve?', a: 'Shiba writes the plan and waits. No workspace run starts, and nothing is published. Planning itself can use a little model time. A pull request or a message is a separate decision later.' },
	{ q: 'What does it cost?', a: 'The software is free under AGPL-3.0-only. When you run it yourself, you pay Cloudflare, and you use your own AI subscription or API key. When we host it, one price covers the company. Those plans are not on sale yet.', link: { href: '/docs/costs/', label: 'See what it costs to run' } },
	{ q: 'Which AI models can I use?', a: 'You can connect OpenAI or Anthropic API keys. If you run Shiba yourself, you can also sign in with a ChatGPT plan.', link: { href: '/docs/model-auth/', label: 'Ways to connect a model' } },
	{ q: 'Where does my data live?', a: 'If you run Shiba yourself, it stays in your installation. That includes your keys, files and workspace records. Model requests go to the providers that you choose.', link: { href: '/security/', label: 'How Shiba handles security' } },
	{ q: 'Do I need GitHub?', a: 'Only for code. Each code run works in one GitHub repository. Drafts, briefs and other files can use a private workspace. Someone sets up file storage for it once.' },
	{ q: 'What is not finished yet?', a: 'Marketing, research, operations and engineering are the main employees. Sales, support, product, design and QA are previews, and we still test them. Paid plans are not on sale yet.', link: { href: '/docs/product-status/', label: 'Current product status' } },
];
