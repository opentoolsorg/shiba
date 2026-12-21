import type { MarketingItem } from '../data/marketing-catalogs';

export interface DetailSource {
	item: MarketingItem;
	basePath: string;
}
export interface Question {
	q: string;
	a: string;
}

/** A name inside a sentence: "Agencies" becomes "agencies", and "B2B SaaS" stays. */
const inSentence = (name: string): string => (/^[A-Z][a-z-]/.test(name) ? name[0]!.toLowerCase() + name.slice(1) : name);

/** Title, description, questions and schema of one detail page. The FAQPage schema uses the same words as the page. */
export function detailMeta({ item, basePath }: DetailSource) {
	const isFeature = basePath === '/features',
		isResearch = basePath === '/research';
	const path = `${basePath}/${item.slug}/`;
	// Fallbacks use the item's own fields, so two pages never share a title or a description.
	const title =
		item.seoTitle ??
		(isFeature
			? `${item.name} — AI employee feature | Shiba`
			: isResearch
				? `${item.name}: ${item.eyebrow.toLowerCase()} | Shiba`
				: `AI employees for ${item.name} — Shiba`);
	const description = item.seoDescription ?? `${item.summary} ${item.points[0]}`;
	const [first, ...rest] = item.points;
	const cover = `${item.summary} First step: ${first}`;
	const name = inSentence(item.name);
	// Each question names the item, so no two pages publish the same questions.
	const questions: Question[] = isResearch
		? [
				{ q: `What does “${item.name}” cover?`, a: cover },
				{ q: `What are the limits of “${item.name}”?`, a: item.boundary },
				{
					q: `What should a team do after reading “${item.name}”?`,
					a: rest.join(' '),
				},
			]
		: [
				{
					q: isFeature
						? `What does “${item.name}” mean in Shiba?`
						: `What does Shiba prepare for ${name}?`,
					a: cover,
				},
				{
					q: isFeature
						? `Does “${item.name}” let work run without a human decision?`
						: `Does Shiba decide anything by itself for ${name}?`,
					a: `No. Shiba prepares work, and a person decides. ${item.boundary}`,
				},
				{
					q: isFeature
						? `What does a job with “${item.name}” look like?`
						: `What does a first job for ${name} look like?`,
					a: `${item.example ?? first} Read the result, the checks, and what is still not certain before you use it.`,
				},
			];
	const schema = [
		{
			'@context': 'https://schema.org',
			'@type': 'WebPage',
			name: title,
			description,
			url: `https://tryshiba.dev${path}`,
			isPartOf: { '@type': 'WebSite', name: 'Shiba', url: 'https://tryshiba.dev/' },
		},
		{
			'@context': 'https://schema.org',
			'@type': 'FAQPage',
			mainEntity: questions.map(({ q, a }) => ({
				'@type': 'Question',
				name: q,
				acceptedAnswer: { '@type': 'Answer', text: a },
			})),
		},
	];
	return { path, title, description, questions, schema };
}

/** Up to three pages of the same kind. */
export function relatedItems(item: MarketingItem, items: MarketingItem[]): MarketingItem[] {
	const named = item.relatedSlugs?.flatMap((slug) => items.filter((entry) => entry.slug === slug));
	return (named ?? items.filter((entry) => entry.slug !== item.slug)).slice(0, 3);
}
