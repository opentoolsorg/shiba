/**
 * Pure helpers for the blog index, category archives and their paginated
 * routes. Kept free of `astro:` imports so the logic can be read and tested
 * without a build; posts are passed in already sorted newest first.
 */
import type { Coat } from './crew';
import type { JournalPost } from './journal';

export type BlogCategory = JournalPost['data']['category'];

/** Shared description for the blog index and its paginated pages. */
export const BLOG_DESCRIPTION =
	'Guides and engineering notes on AI employees: human approval, credential boundaries, self-hosting, model choices and reviewable work, linked to current docs.';

/** Posts per listing page. Page 1 shows the latest post as a featured card plus 11 cards. */
export const PAGE_SIZE = 12;

/** Categories to offer as filters. One with a single post is left out, because its archive is noindexed. */
export function filterCategories(posts: readonly JournalPost[]): BlogCategory[] {
	return (['guide', 'journal', 'note'] as const).filter((c) => posts.filter((p) => p.data.category === c).length >= 2);
}

/** Labels for the category tabs and archive titles. URLs keep the internal category slugs. */
export const CATEGORY_TAB_LABEL: Record<BlogCategory, string> = {
	guide: 'Guides',
	journal: 'Engineering notes',
	note: 'Perspectives',
};

/** The crew member at the top of each category page. */
export const CATEGORY_COAT: Record<BlogCategory, Coat> = { guide: 'support', journal: 'engineering', note: 'marketing' };

export function pageCount(total: number): number {
	return Math.max(1, Math.ceil(total / PAGE_SIZE));
}

/** `/blog/` for page 1, `/blog/page/<n>/` after it. `base` has no trailing slash. */
export function pageHref(base: string, page: number): string {
	return page === 1 ? `${base}/` : `${base}/page/${page}/`;
}

/**
 * The posts shown on one page. Page 1 leads with the newest post as the
 * featured card; the remaining posts on that page form the grid.
 */
export function pageOf(posts: readonly JournalPost[], page: number): { featured: JournalPost | null; grid: JournalPost[] } {
	const slice = posts.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
	if (page === 1) return { featured: slice[0] ?? null, grid: slice.slice(1) };
	return { featured: null, grid: slice };
}

/**
 * Page numbers to show, with `null` standing for a gap. Always includes the
 * first and last page and the neighbours of the current one.
 */
export function pageWindow(current: number, total: number): Array<number | null> {
	const wanted = [...new Set([1, total, current - 1, current, current + 1])]
		.filter((p) => p >= 1 && p <= total)
		.sort((a, b) => a - b);
	const out: Array<number | null> = [];
	let previous = 0;
	for (const p of wanted) {
		if (previous && p - previous > 1) out.push(null);
		out.push(p);
		previous = p;
	}
	return out;
}
