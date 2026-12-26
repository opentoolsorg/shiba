/**
 * The agents of the website: the jobs (`use-cases.ts`) and the employee templates (`templates/`) in one list.
 * A job says what gets done. A template is the ready-made employee that does it. A visitor sees one card for each.
 *
 * Kept free of `astro:` imports so `node --test` can load it directly.
 */
import { AGENT_GROUPS, type AgentGroup } from '../data/agents.ts';
import { USE_CASES } from '../data/use-cases.ts';
import type { Coat } from './crew.ts';
import { loadMarketplace } from './marketplace.ts';

export interface Agent {
	slug: string;
	name: string;
	text: string;
	href: string;
	coat: Coat;
	/** What the visitor must know before a click. No note means that the app has this agent today. */
	note?: 'Early access' | 'Preview';
	/** The words on the card. A job page has a made-up example. A template page has the instructions. */
	action: string;
}

export function loadAgents(): Map<string, Agent> {
	const agents = new Map<string, Agent>();
	for (const job of USE_CASES) {
		agents.set(job.slug, {
			slug: job.slug,
			name: job.name,
			text: job.card,
			href: `/use-cases/${job.slug}/`,
			coat: job.coat,
			note: job.stage === 'early' ? 'Early access' : undefined,
			action: 'See an example',
		});
	}
	for (const item of loadMarketplace().items) {
		if (item.type !== 'template') continue;
		if (agents.has(item.slug)) throw new Error(`Agents: "${item.slug}" is a job and a template`);
		agents.set(item.slug, {
			slug: item.slug,
			name: item.name,
			text: item.description,
			href: `/marketplace/${item.slug}/`,
			coat: AGENT_GROUPS.find((group) => group.agents.includes(item.slug))?.coat ?? 'main',
			note: item.status === 'Preview' ? 'Preview' : undefined,
			action: 'See how it works',
		});
	}
	return agents;
}

export function agentNamed(agents: Map<string, Agent>, slug: string): Agent {
	const agent = agents.get(slug);
	if (!agent) throw new Error(`Agents: there is no job or template with the slug "${slug}"`);
	return agent;
}

export function groupedAgents(
	agents = loadAgents(),
): Array<Omit<AgentGroup, 'agents'> & { agents: Agent[] }> {
	return AGENT_GROUPS.map((group) => ({
		...group,
		agents: group.agents.map((slug) => agentNamed(agents, slug)),
	}));
}
