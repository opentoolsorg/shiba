/**
 * The popup reads the active tab's address once, shows the sanitized form, and
 * writes the draft to a new Shiba tab only when the person clicks. It calls no
 * Shiba API, keeps nothing about the page, and never submits anything: the
 * landing composer holds the draft until its owner sends it.
 */
import {
  DESTINATION_KEY,
  REASON_MESSAGES,
  type HandoffReason,
  handoffUrl,
  normalizeDestination,
  sanitizePageUrl,
} from "./handoff.js";

const noticeNode = document.querySelector("#notice") as HTMLParagraphElement;
const pageNode = document.querySelector("#page") as HTMLParagraphElement;
const draftFieldNode = document.querySelector("#draft-field") as HTMLLabelElement;
const draftNode = document.querySelector("#draft") as HTMLTextAreaElement;
const openNode = document.querySelector("#open") as HTMLButtonElement;
const destinationNode = document.querySelector("#destination") as HTMLSpanElement;
const optionsNode = document.querySelector("#options") as HTMLButtonElement;

let destination: string | null = null;

function showNotice(reason: HandoffReason) {
  noticeNode.textContent = REASON_MESSAGES[reason] ?? REASON_MESSAGES.malformed;
  noticeNode.hidden = false;
}

async function readDestination() {
  const stored = await chrome.storage.local.get(DESTINATION_KEY);
  const result = normalizeDestination(stored[DESTINATION_KEY]);
  return result.ok ? result.origin : null;
}

async function readActivePage() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  // Without the action's activeTab grant Chrome withholds the address entirely.
  if (!tab || typeof tab.url !== "string") return { ok: false, reason: "no-tab-access" } as const;
  return sanitizePageUrl(tab.url);
}

openNode.addEventListener("click", async () => {
  const url = handoffUrl(destination, draftNode.value);
  if (url === null) {
    showNotice("empty-draft");
    return;
  }
  openNode.disabled = true;
  await chrome.tabs.create({ url });
  window.close();
});

optionsNode.addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});

async function start() {
  destination = await readDestination();
  destinationNode.textContent = destination ?? "";
  if (destination === null) {
    showNotice("no-destination");
    return;
  }

  const page = await readActivePage();
  if (!page.ok) {
    showNotice(page.reason);
    return;
  }

  pageNode.textContent = page.url;
  pageNode.hidden = false;
  draftNode.value = page.url;
  draftFieldNode.hidden = false;
  openNode.hidden = false;
}

start();
