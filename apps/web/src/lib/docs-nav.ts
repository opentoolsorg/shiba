import { getSidebar } from '@cloudflare/nimbus-docs/runtime';
import type { Breadcrumb, SidebarItem } from '@cloudflare/nimbus-docs/types';

type Group = Extract<SidebarItem, { type: 'group' }>;
type Page = Extract<SidebarItem, { type: 'link' }>;

export interface DocsTab {
	label: string;
	href: string;
	groups: Group[];
}
export interface DocsNav {
	tabs: DocsTab[];
	/** The tab that holds the page. None on the API reference. */
	tab?: DocsTab;
	/** Where the page is, for the line above its title: Docs / tab / group. */
	crumbs: Breadcrumb[];
}

export const DOCS_HOME = '/docs/';

/** Pages that no sidebar group lists. Links and search reach them. They open Guides unless this says otherwise. */
const UNLISTED: Record<string, string> = {
	'/docs/implementation-status': 'Developers',
	'/docs/sandbox-sdk-1': 'Developers',
	'/docs/waitlist': 'Developers',
	'/docs/integrations-setup': 'Self-hosting',
	'/docs/workspace-ready': 'Self-hosting',
};

const isGroup = (item: SidebarItem): item is Group => item.type === 'group';
export const pagesOf = (items: SidebarItem[]): Page[] =>
	items.flatMap((item) => (isGroup(item) ? pagesOf(item.children) : item.type === 'link' ? [item] : []));

/** The tabs, the open tab and the page's place, from the one sidebar in astro.config.ts. */
export async function getDocsNav(slug: string): Promise<DocsNav> {
	const tabs = (await getSidebar(slug)).filter(isGroup).map((tab): DocsTab => ({
		label: tab.label,
		// The first tab opens the docs home. The others open their first page.
		href: tab.label === 'Guides' ? DOCS_HOME : (pagesOf(tab.children)[0]?.href ?? DOCS_HOME),
		groups: tab.children.filter(isGroup),
	}));
	const holdsPage = (group: Group) => pagesOf(group.children).some((page) => page.isCurrent);
	const tab = tabs.find((t) => t.groups.some(holdsPage)) ?? tabs.find((t) => /^\/docs(\/|$)/.test(slug) && t.label === (UNLISTED[slug] ?? 'Guides'));
	const group = tab?.groups.find(holdsPage);
	const crumbs: Breadcrumb[] = [{ label: 'Docs', href: DOCS_HOME }];
	if (tab) crumbs.push({ label: tab.label });
	if (group && group.label !== tab?.label) crumbs.push({ label: group.label });
	return { tabs, tab, crumbs };
}
