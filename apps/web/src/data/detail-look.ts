import type { Coat, CrewState } from '../lib/crew';
import type { FilmSpec } from '../lib/film';
import { BUSINESSES } from './businesses';
import { CHAT_FILM, JOB_FILMS } from './films';

export interface DetailLook {
	coat: Coat;
	state?: CrewState;
	film?: FilmSpec;
}

/** Which crew member, and which film, stands on each detail page. */
const LOOKS: Record<string, DetailLook> = {
	'/features/approval-gates/': { coat: 'main', state: 'asking', film: JOB_FILMS.report },
	'/features/self-hosted-control/': { coat: 'engineering', state: 'thinking' },
	'/features/employee-templates/': { coat: 'marketing' },
	'/features/private-workspaces/': { coat: 'operations' },
	'/features/reviewable-runs/': { coat: 'research', state: 'done', film: JOB_FILMS.software },
	'/features/integration-catalog/': { coat: 'support', film: CHAT_FILM },
	'/industries/b2b-saas/': { coat: 'engineering' },
	'/industries/startups/': { coat: 'main' },
	'/industries/operations-teams/': { coat: 'operations' },
	'/industries/solo-founders/': { coat: 'main' },
	'/industries/freelancers/': { coat: 'sales' },
	'/industries/real-estate/': { coat: 'sales' },
	'/industries/accounting-finance/': { coat: 'research' },
	'/industries/marketing-teams/': { coat: 'marketing' },
	'/industries/sales-teams/': { coat: 'sales' },
	'/industries/creators-media/': { coat: 'marketing' },
	'/industries/legal-compliance/': { coat: 'research' },
	'/industries/recruiting-hr/': { coat: 'support' },
	'/industries/hospitality/': { coat: 'support' },
	'/research/approval-first-ai/': { coat: 'main', state: 'asking' },
	'/research/self-hosted-agent-architecture/': { coat: 'engineering', state: 'thinking' },
	'/research/human-review-economics/': { coat: 'research', state: 'thinking' },
	'/research/ai-employee-briefs/': { coat: 'marketing' },
	...Object.fromEntries(
		BUSINESSES.map((b) => [`/industries/${b.slug}/`, { coat: b.coat, film: JOB_FILMS[b.film] }]),
	),
};

export const detailLook = (path: string): DetailLook => LOOKS[path] ?? { coat: 'main' };
