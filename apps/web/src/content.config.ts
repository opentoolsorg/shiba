import { defineCollection } from 'astro:content';
import { apiCollection, docsCollection, partialsCollection } from '@cloudflare/nimbus-docs/content';
import { glob } from 'astro/loaders';
// `z` re-exported from `astro:content` is deprecated in Astro 7; the supported
// import is the versioned zod entrypoint.
import { z } from 'astro/zod';

const journalSchema = z.object({
	title: z.string(),
	description: z.string(),
	// Publication date, ISO `YYYY-MM-DD`.
	pubDate: z.coerce.date(),
	// Optional edit date. Rendered as "Updated" only when present.
	updatedDate: z.coerce.date().optional(),
	// Editorial category: guide (how-to), journal (engineering note),
	// note (perspective).
	category: z.enum(['guide', 'journal', 'note']),
	// One line, plain text, shown on the index card. No markdown.
	summary: z.string(),
});

// Blog (/blog): dated guides and engineering notes. Kept separate from
// `docs` because docs are reference material versioned with the code, while
// blog posts are editorial prose about Shiba.
const journal = defineCollection({
	// Posts are addressed as /blog/<slug>/, so pin the entry id to the file stem
	// rather than depending on the loader's path-relative default.
	loader: glob({
		pattern: '**/*.md',
		base: './src/content/journal',
		generateId: ({ entry }) => entry.replace(/\.md$/, ''),
	}),
	schema: journalSchema,
});

// Marketplace (/marketplace): the real docs that ship with each listing,
// read straight from the repository root so the page never drifts from source.
// Ids are repository paths without the extension, e.g.
// `templates/coding-coworker/INSTRUCTIONS`; src/lib/marketplace.ts builds them.
const marketplaceDocs = defineCollection({
	loader: glob({
		pattern: [
			'templates/*/INSTRUCTIONS.md',
			'templates/*/getting-started.md',
			'templates/*/skills/*/SKILL.md',
			'extensions/*/README.md',
		],
		base: '../..',
		generateId: ({ entry }) => entry.replace(/\.md$/, ''),
	}),
	schema: z.object({ name: z.string().optional(), description: z.string().optional() }),
});

export const collections = {
	docs: defineCollection(docsCollection()),
	partials: defineCollection(partialsCollection()),
	api: defineCollection(apiCollection()),
	journal,
	marketplaceDocs,
};
