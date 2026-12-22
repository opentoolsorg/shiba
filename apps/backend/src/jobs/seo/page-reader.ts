/**
 * Reads one public web page that a person named, and returns what a search engine sees in it.
 * The page is data. Nothing in it is followed, and only the address the person gave is opened.
 */
import { type DefaultTreeAdapterTypes, defaultTreeAdapter, parse } from "parse5";
import { isForbiddenEndpointHost } from "../../custom-endpoints.js";
import { assertPublicBrowserUrl } from "../../tools/browser-url.js";
import { JobError } from "../job-model.js";

/** A parsed page takes many times its size in memory, and a Worker has little. */
const MAX_PAGE_BYTES = 800 * 1024;
const MAX_REDIRECTS = 4;
const TIMEOUT_MS = 15_000;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

export interface PageFacts {
  url: string;
  title: string | null;
  description: string | null;
  canonical: string | null;
  noindex: boolean;
  headings: { level: number; text: string }[];
  /** The main text, one block on each line. */
  text: string;
  words: number;
  images: number;
  imagesWithoutAlt: number;
  /** Types in the page's structured data, such as Article or Product. */
  dataTypes: string[];
  /** True when the page is larger than Shiba reads, so the end is missing. */
  cut: boolean;
}

/**
 * Only https. A public name can point at a private machine, and such a machine has no valid
 * certificate for that name.
 */
export function publicPageUrl(raw: string, base?: string): URL {
  const typed = raw.trim();
  const absolute = base || /^[a-z][a-z\d+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`;
  const url = URL.parse(absolute, base);
  if (url?.protocol === "http:" && !url.port) url.protocol = "https:";
  try {
    if (!url || url.protocol !== "https:" || url.port) throw new Error("not a public page");
    assertPublicBrowserUrl(url.href);
    if (isForbiddenEndpointHost(url.hostname)) throw new Error("not a public page");
  } catch {
    throw new JobError("This is not the address of a public web page. Use one that starts with https://.", 400);
  }
  url.hash = "";
  return url;
}

async function readLimited(response: Response): Promise<{ bytes: Uint8Array; cut: boolean }> {
  const reader = response.body?.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  while (reader && size <= MAX_PAGE_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value.subarray(0, Math.max(0, MAX_PAGE_BYTES - size)));
    size += value.byteLength;
  }
  await reader?.cancel().catch(() => {});
  const bytes = new Uint8Array(Math.min(size, MAX_PAGE_BYTES));
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.byteLength;
  }
  return { bytes, cut: size > MAX_PAGE_BYTES };
}

function decode(bytes: Uint8Array, contentType: string): string {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 1_024));
  const charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

function refusal(status: number): JobError {
  if (status === 404 || status === 410) return new JobError("There is no page at this address.", 422);
  if (status === 401 || status === 403 || status === 429 || status === 451)
    return new JobError("The site did not let Shiba read this page.", 422);
  return new JobError(`The site answered with an error (${status}). Try again later.`, 502);
}

export async function readPage(address: string, fetchImpl: typeof fetch = fetch): Promise<PageFacts> {
  let url = publicPageUrl(address);
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    try {
      const response = await fetchImpl(url.href, {
        redirect: "manual",
        signal,
        headers: { Accept: "text/html,application/xhtml+xml", "User-Agent": "ShibaPageReader/1.0" },
      });
      const next = REDIRECTS.has(response.status) ? response.headers.get("location") : null;
      if (next) {
        await response.body?.cancel().catch(() => {});
        // Each hop gets the same check, so a public page cannot send Shiba to a private one.
        url = publicPageUrl(next, url.href);
        continue;
      }
      const type = response.headers.get("content-type") ?? "";
      if (!response.ok || !/^(?:text\/html|application\/xhtml\+xml)\b/i.test(type)) {
        await response.body?.cancel().catch(() => {});
        throw response.ok ? new JobError("This address is not a web page. It can be a file or an image.", 422) : refusal(response.status);
      }
      const { bytes, cut } = await readLimited(response);
      const facts = pageFacts(decode(bytes, type), url.href);
      return { ...facts, cut, noindex: facts.noindex || hidesPage(response.headers.get("x-robots-tag") ?? "") };
    } catch (error) {
      if (error instanceof JobError) throw error;
      throw new JobError(
        signal.aborted ? "The page took too long to answer. Try again later." : "Shiba could not open this page. Check the address.",
        502,
      );
    }
  }
  throw new JobError("This address sends visitors on too many times. Use the final address of the page.", 422);
}

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;
const HIDDEN = new Set(["script", "style", "noscript", "template", "svg", "iframe", "head"]);
/** Parts that repeat on every page of a site, and controls. */
const FRAME = new Set([...HIDDEN, "nav", "header", "footer", "aside", "dialog", "button", "select", "textarea"]);
const BLOCK = new Set("address article blockquote br dd div dl dt figcaption figure form h1 h2 h3 h4 h5 h6 hr li main ol p pre section table td th tr ul".split(" "));
/** A few kilobytes of broken HTML can grow into millions of elements, because the rules repeat open tags. */
const MAX_ELEMENTS = 60_000;
const MAX_HEADINGS = 60;
/** The longest title, description or heading that Shiba keeps. An open tag can make one of a whole page. */
export const MAX_FIELD_CHARS = 500;

const squash = (text: string) => text.replace(/\s+/g, " ").trim();
const isElement = (node: Node): node is Element => "tagName" in node;
const attr = (element: Element | undefined, name: string) => element?.attrs.find((item) => item.name === name)?.value ?? null;
const childrenOf = (node: Node): Node[] => ("childNodes" in node ? node.childNodes : []);
const isShown = (element: Element, skip: ReadonlySet<string>) =>
  !skip.has(element.tagName) && attr(element, "hidden") === null && attr(element, "aria-hidden") !== "true";
/** One by one, because a call cannot take the children of a very long page at once. */
function pushChildren<T>(waiting: (Node | T)[], node: Node): void {
  const children = childrenOf(node);
  for (let index = children.length - 1; index >= 0; index--) waiting.push(children[index]!);
}

function parseLimited(html: string) {
  let count = 0;
  return parse(html, {
    treeAdapter: {
      ...defaultTreeAdapter,
      createElement: (...parts) => {
        if (++count > MAX_ELEMENTS) throw new JobError("This page is too complex for Shiba to read.", 422);
        return defaultTreeAdapter.createElement(...parts);
      },
    },
  });
}

/** Visits elements in page order. A loop, because a page can nest deeper than the call stack. */
function* elements(root: Node, visit: (element: Element) => boolean = () => true): Generator<Element> {
  const waiting: Node[] = [root];
  while (waiting.length) {
    const node = waiting.pop()!;
    if (isElement(node)) {
      if (!visit(node)) continue;
      yield node;
    }
    pushChildren(waiting, node);
  }
}

function textOf(root: Node, skip: ReadonlySet<string>): string {
  let text = "";
  const waiting: (Node | "break")[] = [root];
  while (waiting.length) {
    const node = waiting.pop()!;
    if (node === "break") text += "\n";
    else if ("value" in node) text += node.value.replace(/\s+/g, " ");
    else if (!isElement(node) || isShown(node, skip)) {
      if (isElement(node) && BLOCK.has(node.tagName)) {
        text += "\n";
        waiting.push("break");
      }
      pushChildren(waiting, node);
    }
  }
  return text.split("\n").map(squash).filter(Boolean).join("\n");
}

const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });
/** Words in any language, also one that has no spaces. */
export function* wordsIn(text: string): Generator<string> {
  for (const { segment, isWordLike } of segmenter.segment(text)) if (isWordLike) yield segment.toLowerCase();
}
function wordCount(text: string): number {
  let count = 0;
  for (const _ of wordsIn(text)) count++;
  return count;
}

/** Whether robots rules hide the page. A rule can be for one named robot, and only Google's counts here. */
function hidesPage(rules: string): boolean {
  let forSearch = true;
  return rules.split(",").some((part) => {
    const named = /^\s*(?!max-|unavailable_after)([\w*-]+)\s*:(.*)$/i.exec(part);
    if (named) forSearch = /^(?:\*|googlebot)$/i.test(named[1]!);
    return forSearch && /^\s*(?:noindex|none)\s*$/i.test(named?.[2] ?? part);
  });
}

function typesIn(json: string): string[] {
  const types: string[] = [];
  const visit = (value: unknown, depth: number) => {
    if (depth > 6 || !value || typeof value !== "object") return;
    if (!Array.isArray(value))
      for (const type of [(value as Record<string, unknown>)["@type"]].flat()) if (typeof type === "string") types.push(type);
    for (const item of Object.values(value)) visit(item, depth + 1);
  };
  try {
    visit(JSON.parse(json), 0);
  } catch {
    // Broken structured data gives no types.
  }
  return types;
}

export function pageFacts(html: string, url: string): Omit<PageFacts, "cut"> {
  const document = parseLimited(html);
  const all = [...elements(document)];
  const tagged = (tag: string) => all.filter((element) => element.tagName === tag);
  const metas = tagged("meta");
  const named = (name: string) => metas.filter((element) => attr(element, "name")?.toLowerCase() === name);
  const clean = (value: string | null | undefined) => squash(value ?? "").slice(0, MAX_FIELD_CHARS) || null;

  const title = tagged("title").find((element) => element.namespaceURI === "http://www.w3.org/1999/xhtml");
  const canonical = attr(tagged("link").find((element) => /\bcanonical\b/i.test(attr(element, "rel") ?? "")), "href");
  const body = tagged("body")[0] ?? document;
  const shown = [...elements(body, (element) => element === body || isShown(element, HIDDEN))];
  const articles = shown.filter((element) => element.tagName === "article");
  const main = shown.find((element) => element.tagName === "main") ?? (articles.length === 1 ? articles[0]! : body);
  // Some sites put the page heading in a header, so headings skip only the menus and the footer.
  const headings = [...elements(body, (element) => isShown(element, HIDDEN) && element.tagName !== "nav" && element.tagName !== "footer")]
    .filter((element) => /^h[1-3]$/.test(element.tagName))
    .slice(0, MAX_HEADINGS)
    .map((element) => ({
      level: Number(element.tagName[1]),
      // A heading can be a picture, and its alt text is then the heading.
      text: clean(textOf(element, HIDDEN)) ?? clean([...elements(element)].map((item) => (item.tagName === "img" ? attr(item, "alt") : "")).join(" ")),
    }))
    .flatMap(({ level, text }) => (text ? [{ level, text }] : []));
  const mainText = textOf(main, FRAME);
  const text = wordCount(mainText.slice(0, 2_000)) >= 50 ? mainText : textOf(body, FRAME);
  const images = [...elements(main, (element) => isShown(element, FRAME))].filter((element) => element.tagName === "img");
  const structured = tagged("script").filter((element) => attr(element, "type")?.toLowerCase() === "application/ld+json")
    .flatMap((element) => typesIn(childrenOf(element).map((node) => ("value" in node ? node.value : "")).join("")));
  const inTags = all.flatMap((element) => /^https?:\/\/schema\.org\/(\w+)/i.exec(attr(element, "itemtype") ?? "")?.[1] ?? []);
  return {
    url,
    title: clean(title && textOf(title, new Set())),
    description: clean(attr(named("description")[0], "content")),
    canonical: canonical && canonical.length <= 2_000 ? (URL.parse(canonical, url)?.href ?? null) : null,
    noindex: [...named("robots"), ...named("googlebot")].some((element) => hidesPage(attr(element, "content") ?? "")),
    headings,
    text,
    words: wordCount(text),
    images: images.length,
    // An empty alt text is right for decoration, so only a missing one counts.
    imagesWithoutAlt: images.filter((element) => attr(element, "alt") === null).length,
    dataTypes: [...new Set([...structured, ...inTags].map((type) => type.slice(0, 60)))].slice(0, 20),
  };
}
