import {
	Briefcase01Icon,
	Building03Icon,
	Calculator01Icon,
	Camera01Icon,
	CheckListIcon,
	ComputerTerminal01Icon,
	Home01Icon,
	Hotel01Icon,
	Idea01Icon,
	Layers01Icon,
	Legal01Icon,
	Megaphone01Icon,
	Money01Icon,
	Pen01Icon,
	Rocket01Icon,
	ShoppingCart01Icon,
	Store01Icon,
	Target01Icon,
	UserAdd01Icon,
} from '@hugeicons/core-free-icons';

export type IconSvgObject = readonly (readonly [
	string,
	{ readonly [key: string]: string | number },
])[];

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
