import { mount } from "@cloudflare/nimbus-docs/client";

// Warm the next page the moment its key goes down, so it's ready when the
// press finishes. A plain prefetch link, so sites that turn off Astro's
// prefetch still build.
function warm(href: string) {
  if (document.head.querySelector(`link[rel="prefetch"][href="${CSS.escape(href)}"]`)) return;
  const link = document.createElement("link");
  link.rel = "prefetch";
  link.href = href;
  document.head.append(link);
}

function initPagination(root: HTMLElement): () => void {
  if (root.dataset.keys === "false") return () => {};
  const items = Array.from(root.querySelectorAll<HTMLAnchorElement>("[data-nb-pagination-item]"));

  // [ and ] press the matching key, then go: only while focus is in this bar,
  // so single-key shortcuts never fire from elsewhere on the page (WCAG
  // 2.1.4), and never with a modifier held.
  const onKey = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.defaultPrevented) return;
    const item = items.find((i) => i.dataset.nbPaginationKey === e.key);
    if (!item) return;
    e.preventDefault();
    warm(item.href);
    item.querySelector("[data-slot='pagination-key']")?.setAttribute("data-down", "");
    window.setTimeout(() => item.click(), 140);
  };
  for (const item of items) item.setAttribute("aria-keyshortcuts", item.dataset.nbPaginationKey ?? "");
  root.addEventListener("keydown", onKey);
  return () => root.removeEventListener("keydown", onKey);
}

mount("[data-nb-pagination]", initPagination);
