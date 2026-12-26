import { OFFERED_BUSINESS_TYPES, STARTER_PACKS, type BusinessType } from '@shiba/shared';
import type { Coat } from '../lib/crew';

const COATS: Record<Exclude<BusinessType, 'local-business' | 'other'>, Coat> = {
	'home-services': 'sales',
	'e-commerce': 'support',
	restaurants: 'marketing',
	'health-practices': 'support',
	'beauty-fitness': 'sales',
	'real-estate': 'engineering',
	'accounting-finance': 'operations',
	'law-offices': 'research',
	'education-childcare': 'marketing',
	agencies: 'marketing',
	'consulting-coaching': 'research',
	'engineering-teams': 'engineering',
	'travel-events': 'support',
	'makers-wholesale': 'operations',
};
/** The first cards on the page. The other types keep the order of the app. */
const FIRST: BusinessType[] = [
	'agencies',
	'e-commerce',
	'consulting-coaching',
	'home-services',
	'accounting-finance',
	'engineering-teams',
];
const rank = (type: BusinessType) => (FIRST.includes(type) ? FIRST.indexOf(type) : FIRST.length);

/** The ready teams: the same employees that the app offers to a new workspace of that type. */
export const AGENT_TEAMS = OFFERED_BUSINESS_TYPES.filter(
	(type): type is keyof typeof COATS => type in COATS,
)
	.map((type) => ({
		id: type,
		name: STARTER_PACKS[type].name,
		text: STARTER_PACKS[type].example,
		agents: STARTER_PACKS[type].employees,
		coat: COATS[type],
	}))
	.sort((a, b) => rank(a.id) - rank(b.id));
