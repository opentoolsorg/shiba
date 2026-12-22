import { type ApiModel, type ApiNav, type ApiNavItem, type ApiPageProps, getApiModel, getApiPageIndex, getApiPageProps } from "@cloudflare/nimbus-docs/api";
import type { Breadcrumb } from "@cloudflare/nimbus-docs/types";
import { DOCS_HOME } from "@/lib/docs-nav";
import { firstSentence, GROUPS, groupOfPath, groupWords, operationTitle } from "./words";

export interface Operation {
  coordinate: string;
  title: string;
  method: string;
  path: string;
  href: string;
  /** One line about it. Empty when the OpenAPI file has no description. */
  line: string;
  deprecated?: boolean;
}
export interface OperationGroup {
  tag: string;
  label: string;
  text: string;
  /** The heading's id on the API home. */
  anchor: string;
  /** The group's own page. Absent when no operation names the tag. */
  href?: string;
  operations: Operation[];
}
export interface Reference {
  page: ApiPageProps;
  nav: ApiNav;
  groups: OperationGroup[];
  crumbs: Breadcrumb[];
}

const catalogs = new WeakMap<ApiModel, OperationGroup[]>();

/** Every operation of the API with a readable name, in the groups of `words.ts`. */
function groupsOf(model: ApiModel): OperationGroup[] {
  const known = catalogs.get(model);
  if (known) return known;
  const groups = new Map<string, OperationGroup>();
  const group = (tag: string): OperationGroup => {
    const found = groups.get(tag);
    if (found) return found;
    const made: OperationGroup = { ...groupWords(tag), anchor: `tags.${tag}`, operations: [] };
    groups.set(tag, made);
    return made;
  };
  for (const { coordinate } of getApiPageIndex(model)) {
    const page = getApiPageProps(model, coordinate);
    if (page.kind === "section") {
      const own = group(coordinate.replace(/^tags\./, ""));
      own.href = page.href;
      own.text = firstSentence(page.description) || own.text;
    } else if (page.kind === "operation") {
      const tag = page.breadcrumbs.map(({ href }) => /\/tags\/([^/]+)\/?$/.exec(href)?.[1]).find(Boolean);
      group(tag ?? groupOfPath(page.path)).operations.push({
        coordinate,
        title: operationTitle(page.title, page.method, page.path),
        method: page.method,
        path: page.path,
        href: page.href,
        line: firstSentence(page.description),
        deprecated: page.deprecated,
      });
    }
  }
  // An unknown tag goes to the end, in the order of the OpenAPI file.
  const place = ({ tag }: OperationGroup): number => (GROUPS.findIndex((words) => words.tag === tag) + 1 || GROUPS.length + 1);
  const sorted = [...groups.values()].filter(({ operations }) => operations.length > 0).sort((x, y) => place(x) - place(y));
  catalogs.set(model, sorted);
  return sorted;
}

/** One API page with readable names in its title, sidebar, breadcrumbs and previous/next links. */
export async function readableReference(source: ApiPageProps, collection: string, version?: string): Promise<Reference> {
  const model = await getApiModel(collection, version);
  const groups = groupsOf(model);
  const home = getApiPageProps(model, collection);
  const current = source.coordinate;

  const items: ApiNavItem[] = [
    { coordinate: collection, label: "All operations", kind: "api", href: home.href, active: current === collection, children: [] },
    ...groups.map((group): ApiNavItem => ({
      coordinate: group.anchor,
      label: group.label,
      kind: "section",
      href: group.href,
      active: current === group.anchor,
      expanded: group.operations.some(({ coordinate }) => coordinate === current),
      children: group.operations.map(({ coordinate, title, method, href, deprecated }) => ({
        coordinate, label: title, kind: "operation", method, href, deprecated, active: coordinate === current, children: [],
      })),
    })),
  ];
  // Previous and next follow the sidebar.
  const order = items.flatMap((item) => [item, ...item.children]).filter((item) => item.href);
  const at = order.findIndex((item) => item.coordinate === current);
  const link = (item: ApiNavItem | undefined) => (item?.href ? { label: item.label, href: item.href } : undefined);

  const own = groups.find(({ operations }) => operations.some(({ coordinate }) => coordinate === current));
  const crumbs: Breadcrumb[] = [{ label: "Docs", href: DOCS_HOME }];
  if (current !== collection) crumbs.push({ label: "API reference", href: home.href });
  if (own) crumbs.push({ label: own.label, href: own.href ?? `${home.href}#${own.anchor}` });

  const group = groups.find(({ anchor }) => anchor === current);
  const operation = own?.operations.find(({ coordinate }) => coordinate === current);
  const title = operation?.title ?? group?.label ?? source.title;
  const description = source.description || (operation ? `${operation.title}: ${operation.method} ${operation.path} in the Shiba API.` : group?.text);
  return {
    page: { ...source, title, description },
    nav: { apiSchemaVersion: source.apiSchemaVersion, collection, items, prevNext: { prev: link(order[at - 1]), next: link(order[at + 1]) } },
    groups,
    crumbs,
  };
}
