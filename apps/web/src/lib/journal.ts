import { getCollection, render, type CollectionEntry } from 'astro:content';

// `render()` already returns the heading list; its element type is structural,
// so the local shape below keeps the public surface of this module free of a
// deep internal import.
export interface MarkdownHeading {
	depth: number;
	slug: string;
	text: string;
}

export type JournalPost = CollectionEntry<'journal'>;

export interface TocItem {
	depth: number;
	slug: string;
	text: string;
}

export const CATEGORY_LABEL: Record<JournalPost['data']['category'], string> = {
	guide: 'Guide',
	journal: 'Engineering note',
	note: 'Perspective',
};

/** Newest first. Ties break on title so ordering is stable across builds. */
export function byDateDesc(a: JournalPost, b: JournalPost): number {
	const delta = b.data.pubDate.getTime() - a.data.pubDate.getTime();
	return delta !== 0 ? delta : a.data.title.localeCompare(b.data.title);
}

export const WORDS_PER_MINUTE = 200;

/**
 * Reading time from the raw Markdown body at 200 words per minute, rounded up,
 * never below one minute. Fenced code, image markup, HTML tags, table rules and
 * heading, quote and list markers are not counted as words; link text and inline
 * code are. Code-heavy posts therefore read shorter than their byte length.
 */
export function readingTime(body: string | undefined): number {
	const prose = (body ?? '')
		.replace(/```[\s\S]*?```/g, ' ')
		.replace(/~~~[\s\S]*?~~~/g, ' ')
		.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
		.replace(/<!--[\s\S]*?-->/g, ' ')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/^\s*\|?\s*:?-{3,}:?(\s*\|\s*:?-{3,}:?)*\s*\|?\s*$/gm, ' ')
		.replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
		.replace(/\|/g, ' ');
	const words = prose.split(/\s+/).filter(Boolean).length;
	return Math.max(1, Math.ceil(words / WORDS_PER_MINUTE));
}

/** Ids of the posts that this post's text links to, in order. */
function linkedPosts(post: JournalPost): string[] {
	return [...(post.body ?? '').matchAll(/\]\(\/blog\/([a-z0-9-]+)\//g)].map((match) => match[1]!);
}

/**
 * Three posts to read next, without the current one and those in `skip`. Posts that
 * this post links to come first, then posts that link to it, then the same category,
 * then the rest. Each group is newest first.
 */
export function relatedPosts(
	current: JournalPost,
	posts: readonly JournalPost[],
	skip: readonly string[] = [],
	count = 3,
): JournalPost[] {
	const linked = linkedPosts(current);
	const rank = (p: JournalPost) => {
		if (linked.includes(p.id)) return 0;
		if (linkedPosts(p).includes(current.id)) return 1;
		return p.data.category === current.data.category ? 2 : 3;
	};
	return posts
		.filter((p) => p.id !== current.id && !skip.includes(p.id))
		.sort((a, b) => rank(a) - rank(b) || byDateDesc(a, b) || a.id.localeCompare(b.id))
		.slice(0, count);
}

/**
 * Builds the "On this page" list from the rendered h2/h3 elements. Reading the
 * DOM rather than re-parsing markdown keeps this in step with whatever
 * rehype plugins are active (heading ids included), so no anchor can drift.
 */
function collectToc(headings: readonly MarkdownHeading[]): TocItem[] {
	return headings
		.filter((h) => h.depth === 2 || h.depth === 3)
		.map((h) => ({ depth: h.depth, slug: h.slug, text: h.text }));
}

export async function getPublishedPosts(): Promise<JournalPost[]> {
	const posts = await getCollection('journal');
	return posts.sort(byDateDesc);
}

export interface RenderedPost {
	post: JournalPost;
	/** The article as HTML, without the opening picture: the page draws its own cover. */
	html: string;
	toc: TocItem[];
	minutes: number;
	path: string;
}

export async function renderPost(post: JournalPost): Promise<RenderedPost> {
	const { headings } = await render(post);
	const html = post.rendered?.html;
	if (!html) throw new Error(`Blog post ${post.id} has no rendered text`);
	return {
		post,
		html: html.replace(/^\s*<p>\s*<img [^>]*>\s*<\/p>/, ''),
		toc: collectToc(headings),
		minutes: readingTime(post.body),
		path: `/blog/${post.id}/`,
	};
}

/** Short English date for lists and the article meta line, e.g. "Dec 5, 2026". */
export function formatPostDate(date: Date): string {
	return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** ISO calendar date for `datetime` attributes. */
export function isoDay(date: Date): string {
	return date.toISOString().slice(0, 10);
}
