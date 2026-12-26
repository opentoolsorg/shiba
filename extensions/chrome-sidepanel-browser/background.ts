import { type BrowserCommand, COMMAND_ID, GROUP_TITLE, PROTOCOL_VERSION, approvalKey, exactHost, normalizeDashboardOrigin, parsePageUrl, senderUrlAllowed, validCommand } from "./policy.js";

type State = {
  dashboardOrigin: string | null;
  hostApprovals: Record<string, unknown>;
  hostDenials: Record<string, number>;
  groupId: number | null;
  tabIds: Map<number, string>;
  stoppedAt: number;
  reconnectNonce: string | null;
  activeReconnectNonce: string | null;
};
type BrowserInput = BrowserCommand["input"];
type BrowserAction = BrowserInput["action"];
type ActionResult = {
  ok: boolean;
  action?: BrowserAction;
  approval?: "denied" | "required";
  error?: string;
  url?: string;
  title?: string;
  text?: string;
  tabId?: number;
  clicked?: boolean;
  typed?: boolean;
  stopped?: boolean;
  truncated?: boolean;
};
type ExternalMessage = {
  version?: unknown;
  type?: unknown;
  backendStopped?: unknown;
  reconnectNonce?: unknown;
  commandId?: unknown;
  command?: { input?: { action?: unknown } };
};
type InternalMessage =
  | { type: "shiba.host.approve" | "shiba.host.deny" | "shiba.host.revoke"; host: string }
  | { type: "shiba.panel.configure"; origin: string }
  | { type: "shiba.stop" | "shiba.panel.state" | "shiba.panel.clear" };

const state: State = { dashboardOrigin: null, hostApprovals: {}, hostDenials: {}, groupId: null, tabIds: new Map(), stoppedAt: 0, reconnectNonce: null, activeReconnectNonce: null };
const DASHBOARD_ORIGIN = "dashboardOrigin";
const HOST_APPROVALS = "hostApprovals";
const STOPPED_AT = "stoppedAt";
const OWNED_TABS = "ownedTabs";
const GROUP_ID = "groupId";
const panelPorts = new Set<chrome.runtime.Port>();
let workspaceRevision = 0;
const approvalRevisions = new Map<number, number>();
const COMMAND_CANCELLED = "The person stopped this Chrome browser action.";
const MAX_CANCELLED_COMMANDS = 100;
const cancelledCommands = new Set<string>();

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "shiba.panel" || port.sender.id !== chrome.runtime.id) return;
  panelPorts.add(port);
  port.onMessage.addListener(((message: { type?: unknown; nonce?: unknown } | null | undefined) => {
    if (message?.type === "shiba.panel.reconnect" && typeof message.nonce === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(message.nonce)) {
      state.reconnectNonce = message.nonce;
    }
  }) as (message: unknown) => void);
  port.onDisconnect.addListener(() => {
    panelPorts.delete(port);
    if (!panelPorts.size) {
      state.reconnectNonce = null;
      state.activeReconnectNonce = null;
    }
  });
});

chrome.runtime.onInstalled.addListener(() => chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => undefined));
chrome.action?.onClicked.addListener((tab) => chrome.sidePanel?.open({ windowId: tab.windowId }).catch(() => undefined));

async function load() {
  const stored = await chrome.storage.local.get([DASHBOARD_ORIGIN, HOST_APPROVALS, STOPPED_AT, OWNED_TABS, GROUP_ID]);
  state.dashboardOrigin = (stored[DASHBOARD_ORIGIN] as State["dashboardOrigin"]) ?? null;
  state.hostApprovals = (stored[HOST_APPROVALS] as State["hostApprovals"] | undefined) ?? {};
  state.stoppedAt = (stored[STOPPED_AT] as State["stoppedAt"] | undefined) ?? 0;
  state.tabIds = new Map(Object.entries((stored[OWNED_TABS] as Record<string, unknown> | undefined) ?? {}).map(([id, session]): [number, string] => [Number(id), String(session)]).filter(([id]) => Number.isInteger(id) && id > 0));
  state.groupId = Number.isInteger(stored[GROUP_ID]) ? stored[GROUP_ID] as number : null;
  if (!state.dashboardOrigin) await closeOwnedTabs();
}
async function saveStoppedAt() {
  if (state.stoppedAt) await chrome.storage.local.set({ [STOPPED_AT]: state.stoppedAt });
  else await chrome.storage.local.remove(STOPPED_AT);
}
async function saveHostApprovals() { await chrome.storage.local.set({ [HOST_APPROVALS]: state.hostApprovals }); }
async function saveOwnedTabs() {
  await chrome.storage.local.set({
    [OWNED_TABS]: Object.fromEntries([...state.tabIds].map(([id, session]) => [String(id), session])),
    [GROUP_ID]: state.groupId,
  });
}
const loaded = load();

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes[DASHBOARD_ORIGIN]) {
    const next = (changes[DASHBOARD_ORIGIN].newValue as State["dashboardOrigin"]) ?? null;
    void changeDashboardOrigin(next);
  }
  if (changes[HOST_APPROVALS]) state.hostApprovals = (changes[HOST_APPROVALS].newValue as State["hostApprovals"] | undefined) ?? {};
  if (changes[STOPPED_AT]) state.stoppedAt = (changes[STOPPED_AT].newValue as State["stoppedAt"] | undefined) ?? 0;
});

function approvalSender(senderUrl: string | undefined) {
  try {
    const approval = new URL(chrome.runtime.getURL("approval.html"));
    const sender = new URL(senderUrl ?? "");
    return sender.origin === approval.origin && sender.pathname === approval.pathname;
  } catch { return false; }
}

async function changeDashboardOrigin(origin: string | null) {
  if (origin === state.dashboardOrigin) return;
  const prefix = approvalKey(state.dashboardOrigin, "");
  for (const key of Object.keys(state.hostApprovals)) if (key.startsWith(prefix)) delete state.hostApprovals[key];
  state.dashboardOrigin = origin;
  workspaceRevision++;
  state.reconnectNonce = null;
  state.activeReconnectNonce = null;
  await Promise.all([closeOwnedTabs(), saveHostApprovals()]);
}

function commandError(command: BrowserCommand, error: string) {
  return { version: PROTOCOL_VERSION, commandId: command.id, result: { ok: false, action: command.input.action, error } };
}
async function tab(id: number) {
  try { return await chrome.tabs.get(id); } catch { return null; }
}
async function ownTab(id: number, session: string) {
  if (state.tabIds.get(id) !== session) return null;
  const owned = await tab(id);
  if (!owned) {
    state.tabIds.delete(id);
    void saveOwnedTabs();
  }
  return owned;
}
async function closeOwnedTabs() {
  const ids = [...state.tabIds.keys()];
  state.tabIds.clear();
  if (ids.length) await chrome.tabs.remove(ids).catch(() => undefined);
  state.groupId = null;
  await saveOwnedTabs();
}
async function setStopped() {
  state.stoppedAt = Date.now();
  state.reconnectNonce = null;
  state.activeReconnectNonce = null;
  await saveStoppedAt();
  await closeOwnedTabs();
}
async function group() {
  if (state.groupId !== null) {
    try { return await chrome.tabGroups.get(state.groupId); } catch { state.groupId = null; }
  }
  return null;
}
async function openTab(url: string, session: string, revision: number) {
  const created = await chrome.tabs.create({ url, active: true });
  if (revision !== workspaceRevision) {
    await chrome.tabs.remove(created.id).catch(() => undefined);
    throw new Error("The workspace address changed before Chrome could act.");
  }
  state.tabIds.set(created.id, session);
  const existing = await group();
  state.groupId = existing ? await chrome.tabs.group({ groupId: existing.id, tabIds: [created.id] }) : await chrome.tabs.group({ tabIds: [created.id] });
  await chrome.tabGroups.update(state.groupId, { title: GROUP_TITLE, color: "blue", collapsed: false });
  await saveOwnedTabs();
  return created;
}
function hostApproved(url: URL) {
  const host = exactHost(url);
  const key = approvalKey(state.dashboardOrigin, host);
  if (state.hostApprovals[key] === true) return true;
  if (key in state.hostApprovals) {
    delete state.hostApprovals[key];
    void saveHostApprovals();
  }
  return false;
}
function cancelCommand(id: string) {
  cancelledCommands.add(id);
  const [oldest] = cancelledCommands;
  if (cancelledCommands.size > MAX_CANCELLED_COMMANDS && oldest) cancelledCommands.delete(oldest);
}
function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function waitApproval(url: URL, { id, expiresAt }: BrowserCommand, revision: number): Promise<{ approval?: "stopped" | "cancelled" | "denied" | "required" }> {
  const host = exactHost(url);
  if (hostApproved(url)) return {};
  const key = approvalKey(state.dashboardOrigin, host);
  const askedAt = Date.now();
  const approvalTab = await chrome.tabs.create({ url: chrome.runtime.getURL(`approval.html?host=${encodeURIComponent(host)}`) });
  approvalRevisions.set(approvalTab.id, revision);
  try {
    const deadline = Math.min(expiresAt ?? Number.POSITIVE_INFINITY, askedAt + 120_000);
    while (Date.now() < deadline) {
      if (revision !== workspaceRevision) return { approval: "denied" };
      if (state.stoppedAt) return { approval: "stopped" };
      if (cancelledCommands.has(id)) return { approval: "cancelled" };
      if (hostApproved(url)) return {};
      if ((state.hostDenials[key] ?? 0) >= askedAt) {
        delete state.hostDenials[key];
        return { approval: "denied" };
      }
      if (!await tab(approvalTab.id)) return { approval: "denied" };
      await sleep(200);
    }
    return { approval: "required" };
  } finally {
    approvalRevisions.delete(approvalTab.id);
    if (approvalTab?.id !== undefined) await chrome.tabs.remove(approvalTab.id).catch(() => undefined);
  }
}
async function executeInTab(tabId: number, input: BrowserInput, expectedHost: string): Promise<ActionResult> {
  const [result] = await chrome.scripting.executeScript({
    target: { tabId },
    func: async (action: BrowserAction, selector: unknown, text: unknown, host: string) => {
      if (location.host !== host) return { ok: false, action, url: location.href, error: "The owned tab navigated before Chrome could act; approval was not carried to the new host." };
      const sensitive = (element: unknown) => {
        if (!(element instanceof HTMLElement)) return false;
        const type = element.getAttribute("type")?.toLowerCase() ?? "";
        const autocomplete = element.getAttribute("autocomplete")?.toLowerCase() ?? "";
        const name = `${element.getAttribute("name") ?? ""} ${element.id ?? ""} ${element.getAttribute("aria-label") ?? ""}`.toLowerCase();
        return type === "password" || autocomplete.startsWith("cc-") || autocomplete === "one-time-code" || autocomplete.includes("password") ||
          /password|otp|one-time-code|cc-number|cc-csc|card-number|cvv|cvc/.test(name);
      };
      if (action === "read") {
        const body = document.body?.innerText ?? "";
        return { ok: true, action, title: document.title, url: location.href, text: body.slice(0, 8000), truncated: body.length > 8000 };
      }
      const element = document.querySelector(selector as string);
      if (!(element instanceof HTMLElement)) return { ok: false, action, url: location.href, error: "Element not found." };
      if (sensitive(element)) return { ok: false, action, url: location.href, error: "Password, one-time-code, and payment card fields are never automated." };
      element.scrollIntoView({ block: "center", inline: "center" });
      const disabled = element.matches(":disabled,[aria-disabled='true']");
      if (disabled) return { ok: false, action, url: location.href, error: "Element is disabled." };
      if (action === "click") {
        // Shiba asks the person first only when the selector itself says "submit".
        const control = element.closest("button,input") ?? element.closest("label")?.control;
        const button = control as HTMLButtonElement | HTMLInputElement | null | undefined;
        if (button?.form && (button.type === "submit" || button.type === "image") && !/submit/i.test(selector as string)) {
          return { ok: false, action, url: location.href, error: "This element submits a form. Use a selector that contains \"submit\", such as button[type=\"submit\"], so that the person can approve it." };
        }
        element.click();
        return { ok: true, action, url: location.href };
      }
      if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element.isContentEditable)) return { ok: false, action, url: location.href, error: "Element cannot receive text." };
      element.focus();
      if (element.isContentEditable) element.textContent = text as string;
      else {
        (element as HTMLInputElement).value = text as string;
        element.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text as string }));
      }
      element.dispatchEvent(new Event("change", { bubbles: true }));
      return { ok: true, action, url: location.href };
    },
    args: [input.action, input.selector ?? "", input.text ?? "", expectedHost],
  });
  return result?.result ?? { ok: false, action: input.action, error: "Chrome could not act in the tab." };
}

function cut(value: string, max: number) {
  return typeof value === "string" && value.length > max ? value.slice(0, max) : value;
}
function normalizeResult(result: ActionResult, action: BrowserAction) {
  const clean: ActionResult = typeof result === "object" && result !== null ? { ...result } : { ok: false, error: "Chrome browser action failed." };
  clean.action = action;
  if (typeof clean.url === "string") clean.url = cut(clean.url, 2048);
  if (typeof clean.title === "string") clean.title = cut(clean.title, 500);
  if (typeof clean.error === "string") clean.error = cut(clean.error, 1000);
  if (typeof clean.text === "string") clean.text = cut(clean.text, 12_000);
  if (clean.ok) delete clean.error;
  else {
    delete clean.tabId; delete clean.text; delete clean.clicked; delete clean.typed; delete clean.stopped;
    if (typeof clean.error !== "string" || !clean.error) clean.error = "Chrome browser action failed.";
  }
  return clean;
}

async function execute(command: BrowserCommand): Promise<ActionResult> {
  const input = command.input;
  const revision = workspaceRevision;
  try {
    if (input.action === "stop") {
      await setStopped();
      return { ok: true, action: "stop", stopped: true };
    }
    const url = input.action === "open" ? parsePageUrl(input.url) : null;
    if (input.action === "open" && !url) return { ok: false, action: input.action, error: "Unsupported page URL." };
    if (command.expiresAt <= Date.now()) return { ok: false, action: input.action, error: "The command expired before Chrome could run it." };
    if (state.stoppedAt) return { ok: false, action: input.action, error: "The person stopped this Chrome browser session." };
    if (cancelledCommands.has(command.id)) return { ok: false, action: input.action, error: COMMAND_CANCELLED };
    if (url) {
      const approval = await waitApproval(url, command, revision);
      if (cancelledCommands.has(command.id)) return { ok: false, action: input.action, error: COMMAND_CANCELLED };
      if (approval.approval === "stopped" || state.stoppedAt) return { ok: false, action: input.action, error: "The person stopped this Chrome browser session." };
      if (approval.approval === "denied") return { ok: false, action: input.action, approval: "denied", error: `Exact host approval was denied for ${exactHost(url)}.` };
      if (approval.approval) return { ok: false, action: input.action, approval: "required", error: `Exact host approval is required for ${exactHost(url)}.` };
      if (command.expiresAt <= Date.now()) return { ok: false, action: input.action, error: "The command expired before Chrome could run it." };
      if (state.stoppedAt) return { ok: false, action: input.action, error: "The person stopped this Chrome browser session." };
      if (revision !== workspaceRevision) return { ok: false, action: input.action, error: "The workspace address changed before Chrome could act." };
      const created = await openTab(url.href, command.session, revision);
      return { ok: true, action: input.action, url: url.href, tabId: created.id, title: created.title ?? "" };
    }
    let target = null;
    for (const [id, session] of state.tabIds) {
      if (session !== command.session) continue;
      const candidate = await ownTab(id, command.session);
      if (candidate && candidate.active) { target = candidate; break; }
      if (!target && candidate) target = candidate;
    }
    if (!target) return { ok: false, action: input.action, error: "The agent owns no browser tab for this chat. Open a URL first." };
    target = await ownTab(target.id, command.session);
    const current = parsePageUrl(target?.url ?? "");
    if (!current) return { ok: false, action: input.action, error: "The active owned tab is not on a supported HTTP or HTTPS page." };
    if (revision !== workspaceRevision) return { ok: false, action: input.action, error: "The workspace address changed before Chrome could act." };
    if (!hostApproved(current)) {
      const approval = await waitApproval(current, command, revision);
      if (cancelledCommands.has(command.id)) return { ok: false, action: input.action, error: COMMAND_CANCELLED };
      if (approval.approval === "stopped" || state.stoppedAt) return { ok: false, action: input.action, error: "The person stopped this Chrome browser session." };
      if (approval.approval === "denied") return { ok: false, action: input.action, approval: "denied", error: `Exact host approval was denied for ${exactHost(current)}.` };
      if (approval.approval) return { ok: false, action: input.action, approval: "required", error: `Exact host approval is required for ${exactHost(current)}.` };
    }
    target = await ownTab((target as chrome.tabs.IdentifiedTab).id, command.session);
    const beforeAct = parsePageUrl(target?.url ?? "");
    if (!beforeAct) return { ok: false, action: input.action, error: "The owned tab navigated away before Chrome could act." };
    if (!hostApproved(beforeAct)) return { ok: false, action: input.action, approval: "required", error: `Exact host approval is required for ${exactHost(beforeAct)}.` };
    if (command.expiresAt <= Date.now()) return { ok: false, action: input.action, error: "The command expired before Chrome could run it." };
    if (state.stoppedAt) return { ok: false, action: input.action, error: "The person stopped this Chrome browser session." };
    if (revision !== workspaceRevision) return { ok: false, action: input.action, error: "The workspace address changed before Chrome could act." };
    if (cancelledCommands.has(command.id)) return { ok: false, action: input.action, error: COMMAND_CANCELLED };
    return await executeInTab((target as chrome.tabs.IdentifiedTab).id, input, beforeAct.host);
  } catch (error) {
    return { ok: false, action: input.action, error: error instanceof Error ? error.message : "Chrome browser action failed." };
  }
}

chrome.runtime.onMessageExternal.addListener(((message: ExternalMessage | null, sender, sendResponse) => {
  void (async () => {
    await loaded;
    if (!senderUrlAllowed(sender.url, state.dashboardOrigin) || typeof message !== "object" || message === null || message.version !== PROTOCOL_VERSION) {
      sendResponse({ ok: false, error: "Sender is not an allowed Shiba dashboard page." });
      return;
    }
    if (message.type === "shiba.connect") {
      if (message.backendStopped === true && !state.stoppedAt) await setStopped();
      const reconnectNonce = message.backendStopped === true ? state.reconnectNonce : null;
      if (reconnectNonce) {
        state.reconnectNonce = null;
        state.activeReconnectNonce = reconnectNonce;
      }
      sendResponse({ ok: true, connected: true, reconnectNonce: reconnectNonce ?? undefined, stoppedAt: state.stoppedAt || undefined });
      return;
    }
    if (message.type === "shiba.resumed") {
      if (!panelPorts.size || !state.activeReconnectNonce || message.reconnectNonce !== state.activeReconnectNonce) {
        sendResponse({ ok: false, error: "A live panel reconnect is required." });
        return;
      }
      state.stoppedAt = 0;
      state.reconnectNonce = null;
      state.activeReconnectNonce = null;
      await saveStoppedAt();
      sendResponse({ ok: true });
      return;
    }
    if (message.type === "shiba.command") {
      if (state.stoppedAt && message.command?.input?.action !== "stop") {
        sendResponse({ ok: false, error: "Session is stopped." });
        return;
      }
      const command = validCommand(message.command);
      if (!command) {
        sendResponse({ ok: false, error: "Malformed or forbidden command." });
        return;
      }
      const result = normalizeResult(await execute(command), command.input.action);
      sendResponse({ ok: true, accepted: true, commandId: command.id, result });
      return;
    }
    if (message.type === "shiba.cancel") {
      if (typeof message.commandId !== "string" || !COMMAND_ID.test(message.commandId)) {
        sendResponse({ ok: false, error: "Malformed cancel." });
        return;
      }
      cancelCommand(message.commandId);
      sendResponse({ ok: true });
      return;
    }
    sendResponse({ ok: false, error: "Unknown extension message." });
  })().catch((error) => sendResponse({ ok: false, error: error instanceof Error ? error.message : "Extension failure." }));
  return true;
}) as chrome.runtime.MessageListener);

chrome.runtime.onMessage.addListener(((message: InternalMessage | null, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || typeof message !== "object" || message === null) return false;
  void (async () => {
    await loaded;
    if (message.type === "shiba.host.approve" || message.type === "shiba.host.deny") {
      const tabId = sender.tab?.id;
      if (!state.dashboardOrigin || !approvalSender(sender.url) || tabId === undefined || approvalRevisions.get(tabId) !== workspaceRevision) {
        throw new Error("Invalid approval sender.");
      }
      if (message.type === "shiba.host.deny") {
        state.hostDenials[approvalKey(state.dashboardOrigin, message.host)] = Date.now();
        sendResponse({ ok: true });
        return;
      }
      state.hostApprovals[approvalKey(state.dashboardOrigin, message.host)] = true;
      await saveHostApprovals();
      sendResponse({ ok: true });
      return;
    }
    if (message.type === "shiba.host.revoke") {
      delete state.hostApprovals[approvalKey(state.dashboardOrigin, message.host)];
      await saveHostApprovals();
      sendResponse({ ok: true });
      return;
    }
    if (message.type === "shiba.stop") {
      await setStopped();
      sendResponse({ ok: true });
      return;
    }
    if (message.type === "shiba.panel.configure" || message.type === "shiba.panel.clear") {
      if (message.type === "shiba.panel.configure") {
        const configured = normalizeDashboardOrigin(message.origin);
        if (!configured.ok) throw new Error("Unsupported Shiba address.");
        await Promise.all([
          changeDashboardOrigin(configured.origin),
          chrome.storage.local.set({ [DASHBOARD_ORIGIN]: configured.origin }),
        ]);
      } else {
        await Promise.all([changeDashboardOrigin(null), chrome.storage.local.remove(DASHBOARD_ORIGIN)]);
      }
      sendResponse({ ok: true });
      return;
    }
    if (message.type === "shiba.panel.state") {
      sendResponse({ ok: true, origin: state.dashboardOrigin, hostApprovals: Object.keys(state.hostApprovals), stoppedAt: state.stoppedAt });
      return;
    }
    sendResponse({ ok: false, error: "Unknown panel message." });
  })().catch((error: Error) => sendResponse({ ok: false, error: error.message ?? "Extension failure." }));
  return true;
}) as chrome.runtime.MessageListener);
