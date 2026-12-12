import { normalizeDashboardOrigin, workspaceFrameUrl } from "./policy.js";

type PanelState = { origin?: string | null; stoppedAt?: number; hostApprovals?: string[] };

const workspace = document.querySelector("#workspace") as HTMLIFrameElement;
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
let panelPort: chrome.runtime.Port | null = null;
let workspaceUrl: string | null = null;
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
  workspaceEmpty.hidden = originForm.hidden = Boolean(url);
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
async function useOrigin(origin: string) {
  await chrome.runtime.sendMessage({ type: "shiba.panel.configure", origin });
  await render();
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
  void useOrigin(normalized.origin);
});
connectActive.addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url) return;
  let activeOrigin: string;
  try { activeOrigin = new URL(tab.url).origin; } catch { return; }
  const normalized = normalizeDashboardOrigin(activeOrigin);
  if (!normalized.ok) { originError.textContent = "The active tab is not a Shiba address."; return; }
  panelPort?.postMessage({ type: "shiba.panel.reconnect", nonce: crypto.randomUUID() });
  originError.textContent = "";
  await useOrigin(normalized.origin);
});
reload.addEventListener("click", () => { if (workspaceUrl) workspace.src = workspaceUrl; });
openTab.addEventListener("click", () => { if (workspaceUrl) void chrome.tabs.create({ url: workspaceUrl }); });
stop.addEventListener("click", async () => { await chrome.runtime.sendMessage({ type: "shiba.stop" }); void render(); });
void render(); setInterval(() => void render(), 1500);
