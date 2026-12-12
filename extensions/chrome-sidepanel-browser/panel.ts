import { normalizeDashboardOrigin, workspaceFrameUrl } from "./policy.js";

type PanelState = { origin?: string | null; stoppedAt?: number; hostApprovals?: string[] };

const workspace = document.querySelector("#workspace") as HTMLIFrameElement;
const setup = document.querySelector("#setup") as HTMLElement;
const workspaceEmpty = document.querySelector("#workspace-empty") as HTMLParagraphElement;
const originForm = document.querySelector("#origin-form") as HTMLFormElement;
const originInput = document.querySelector("#origin") as HTMLInputElement;
const originError = document.querySelector("#origin-error") as HTMLParagraphElement;
const connection = document.querySelector("#connection") as HTMLParagraphElement;
const stateText = document.querySelector("#state") as HTMLParagraphElement;
const approvals = document.querySelector("#approvals") as HTMLUListElement;
const stop = document.querySelector("#stop") as HTMLButtonElement;
const connectActive = document.querySelector("#connect-active") as HTMLButtonElement;
const reload = document.querySelector("#reload") as HTMLButtonElement;
const openTab = document.querySelector("#open-tab") as HTMLButtonElement;
const changeOrigin = document.querySelector("#change-origin") as HTMLButtonElement;
const clearWorkspace = document.querySelector("#clear-workspace") as HTMLButtonElement;
const confirmOrigin = document.querySelector("#confirm-origin") as HTMLDialogElement;
const confirmAddress = document.querySelector("#confirm-address") as HTMLElement;
let panelPort: chrome.runtime.Port | null = null;
let workspaceUrl: string | null = null;
let editingOrigin = false;
function connectPanel() {
  let port: chrome.runtime.Port;
  try { port = chrome.runtime.connect({ name: "shiba.panel" }); } catch { return; }
  panelPort = port;
  port.onDisconnect.addListener(() => {
    if (panelPort === port) panelPort = null;
    setTimeout(connectPanel, 1000);
  });
}
connectPanel();
function showWorkspace(url: string | null) {
  const changed = url !== workspaceUrl;
  workspaceUrl = url;
  reload.disabled = !url;
  openTab.disabled = !url;
  workspace.hidden = !url;
  changeOrigin.hidden = clearWorkspace.hidden = !url;
  workspaceEmpty.hidden = Boolean(url);
  setup.hidden = Boolean(url) && !editingOrigin;
  changeOrigin.setAttribute("aria-expanded", String(Boolean(url) && editingOrigin));
  if (!url) {
    if (workspace.getAttribute("src") !== "about:blank") workspace.src = "about:blank";
    return;
  }
  if (changed) workspace.src = url;
}
async function render() {
  const response = await chrome.runtime.sendMessage({ type: "shiba.panel.state" }).catch(() => null) as PanelState | null;
  const origin = response?.origin ?? null;
  connection.textContent = origin ? `Workspace: ${origin}` : "No Shiba address configured.";
  stateText.textContent = response?.stoppedAt ? `Stopped at ${new Date(response.stoppedAt).toLocaleTimeString()}.` : "Ready. The agent cannot act without your Shiba Chat request.";
  showWorkspace(workspaceFrameUrl(origin));
  approvals.textContent = "";
  const prefix = origin ? `host:${origin}:` : "";
  const entries = (response?.hostApprovals ?? []).filter((key) => prefix && key.startsWith(prefix)).map((key) => key.slice(prefix.length)).sort();
  if (!entries.length) {
    const li = document.createElement("li"); li.textContent = "No hosts approved."; approvals.append(li);
  }
  for (const host of entries) {
    const li = document.createElement("li");
    const label = document.createElement("span"); label.textContent = host;
    const revoke = document.createElement("button"); revoke.type = "button"; revoke.textContent = "Revoke";
    revoke.addEventListener("click", async () => { await chrome.runtime.sendMessage({ type: "shiba.host.revoke", host }); void render(); });
    li.append(label, revoke); approvals.append(li);
  }
}
async function updateWorkspace(message: { type: "shiba.panel.configure"; origin: string } | { type: "shiba.panel.clear" }, reconnect = false) {
  originError.textContent = "";
  try {
    const response = await chrome.runtime.sendMessage(message) as { ok?: boolean } | undefined;
    if (!response?.ok) throw new Error();
    if (reconnect) panelPort?.postMessage({ type: "shiba.panel.reconnect", nonce: crypto.randomUUID() });
    editingOrigin = false;
    originInput.value = "";
    await render();
    if (message.type === "shiba.panel.clear") originInput.focus();
  } catch {
    originError.textContent = "Could not update the workspace address. Try again.";
  }
}
function useOrigin(origin: string, reconnect = false) {
  if (confirmOrigin.open) return;
  const save = () => void updateWorkspace({ type: "shiba.panel.configure", origin }, reconnect);
  if (workspaceFrameUrl(origin) === workspaceUrl) {
    save();
    return;
  }
  confirmAddress.textContent = origin;
  confirmOrigin.returnValue = "";
  confirmOrigin.addEventListener("close", () => {
    if (confirmOrigin.returnValue === "confirm") save();
  }, { once: true });
  confirmOrigin.showModal();
}
originForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const normalized = normalizeDashboardOrigin(originInput.value);
  if (!normalized.ok) {
    originError.textContent = normalized.reason === "insecure-destination" ? "Only https addresses, or http on this computer, are accepted." : "Enter the address Shiba is served from, with no path or query.";
    return;
  }
  originError.textContent = "";
  originInput.value = normalized.origin;
  useOrigin(normalized.origin);
});
connectActive.addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url) return;
  let activeOrigin: string;
  try { activeOrigin = new URL(tab.url).origin; } catch { return; }
  const normalized = normalizeDashboardOrigin(activeOrigin);
  if (!normalized.ok) { originError.textContent = "The active tab is not a Shiba address."; return; }
  originError.textContent = "";
  useOrigin(normalized.origin, true);
});
changeOrigin.addEventListener("click", () => {
  editingOrigin = !editingOrigin;
  showWorkspace(workspaceUrl);
  if (editingOrigin) originInput.focus();
});
clearWorkspace.addEventListener("click", () => void updateWorkspace({ type: "shiba.panel.clear" }));
reload.addEventListener("click", () => { if (workspaceUrl) workspace.src = workspaceUrl; });
openTab.addEventListener("click", () => { if (workspaceUrl) void chrome.tabs.create({ url: workspaceUrl }); });
stop.addEventListener("click", async () => { await chrome.runtime.sendMessage({ type: "shiba.stop" }); void render(); });
void render(); setInterval(() => void render(), 1500);
