const $ = (id: string): any => document.getElementById(id);
const elements = {
  notice: $("notice"),
  sessionCard: $("session-card"),
  startSession: $("start-session"),
  app: $("installer-app"),
  connectionPill: $("connection-pill"),
  connect: $("connect-cloudflare"),
  disconnect: $("disconnect-cloudflare"),
  configPill: $("config-pill"),
  form: $("target-form"),
  accountId: $("account-id"),
  workerName: $("worker-name"),
  workersSubdomain: $("workers-subdomain"),
  workerHost: $("worker-host"),
  accessEmails: $("access-emails"),
  loadAccounts: $("load-accounts"),
  accountList: $("account-list"),
  runPill: $("run-pill"),
  startInstall: $("start-install"),
  retryInstall: $("retry-install"),
  startOver: $("start-over"),
  manual: $("manual-prerequisites"),
  steps: $("steps"),
  events: $("events"),
};

const STEP_DESCRIPTIONS = {
  "authenticated/account": "Verify the selected Cloudflare account with the connected OAuth token.",
  gateway: "Create or adopt the authenticated AI Gateway declared by the artifact.",
  resources: "Create or adopt data resources and refuse incompatible drift.",
  access:
    "Upload the inert locked artifact before creating Access applications and capturing the AUD.",
  upload: "Upload the open artifact only after lock-first Access setup is complete.",
  publish: "Attach the hostname and exact cron schedules.",
  wake: "Require a public machine health response without the locked-bootstrap header.",
};

let snapshot: any = null;
let csrfToken = "";
let pollTimer = 0;

function showNotice(text: any, isError = false) {
  elements.notice.textContent = text;
  elements.notice.hidden = !text;
  elements.notice.classList.toggle("is-error", isError);
}
function errorText(error: any) {
  if (error && typeof error.message === "string") return error.message;
  return "The installer request failed.";
}
async function api(path: string, options: RequestInit = {}): Promise<any> {
  const headers = new Headers(options.headers || {});
  if (options.body) headers.set("content-type", "application/json");
  if (csrfToken && options.method && options.method !== "GET")
    headers.set("x-installer-csrf", csrfToken);
  const response = await fetch(path, { credentials: "same-origin", ...options, headers });
  const text = await response.text();
  let body: any = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = {};
  }
  if (!response.ok)
    throw new Error(
      typeof body.message === "string" ? body.message : `Request failed (${response.status})`,
    );
  return body;
}
function snapshotFromResponse(body: any) {
  if (!body || typeof body !== "object") return null;
  if (body.snapshot && typeof body.snapshot === "object") return body.snapshot;
  return typeof body.csrfToken === "string" ? body : null;
}
function updateSnapshot(next: any) {
  const nextSnapshot = snapshotFromResponse(next);
  if (!nextSnapshot) return;
  snapshot = nextSnapshot;
  csrfToken = typeof nextSnapshot.csrfToken === "string" ? nextSnapshot.csrfToken : csrfToken;
  render();
}
function stepClass(status: any) {
  return ["complete", "running", "failed", "blocked"].includes(status) ? status : "";
}
function setPill(element: any, text: any, status = "") {
  element.textContent = text;
  element.className = `pill ${status}`.trim();
}
function render() {
  if (!snapshot) return;
  elements.sessionCard.hidden = true;
  elements.app.hidden = false;
  const run = snapshot.run || {};
  const connection = snapshot.oauth || {};
  const connected = connection.status === "connected";
  setPill(
    elements.connectionPill,
    connected ? "Connected" : connection.status || "Not connected",
    connected ? "complete" : connection.status === "expired" ? "failed" : "",
  );
  elements.connect.disabled = connected || run.status === "running";
  elements.disconnect.disabled = !connected || run.status === "running";

  const config = snapshot.config;
  if (config) {
    if (document.activeElement !== elements.accountId)
      elements.accountId.value = config.accountId || "";
    if (document.activeElement !== elements.workerName)
      elements.workerName.value = config.workerName || "";
    if (document.activeElement !== elements.workersSubdomain)
      elements.workersSubdomain.value = config.workersSubdomain || "";
    if (document.activeElement !== elements.workerHost)
      elements.workerHost.value = config.workerHost || "";
    if (document.activeElement !== elements.accessEmails)
      elements.accessEmails.value = Array.isArray(config.accessEmails)
        ? config.accessEmails.join(", ")
        : "";
  }
  const locked = Boolean(snapshot.configLocked) || run.status === "running";
  for (const input of elements.form.querySelectorAll("input")) input.disabled = locked;
  elements.form.querySelector("button[type=submit]").disabled = locked;
  setPill(elements.configPill, locked ? "Locked" : "Editable", locked ? "running" : "");

  setPill(elements.runPill, run.status || "idle", stepClass(run.status));
  elements.startInstall.disabled =
    !connected || !config || run.status === "running" || run.status === "complete";
  elements.retryInstall.disabled =
    !connected ||
    !config ||
    run.status === "running" ||
    !["failed", "blocked"].includes(run.status || "");
  elements.startOver.disabled = run.status === "running";

  renderManual(run);
  renderSteps(snapshot.steps || []);
  renderEvents(snapshot.events || []);
  schedulePoll(run.status === "running" ? 1800 : 5000);
}
function renderManual(run: any) {
  const runError = run.error && typeof run.error === "object" ? run.error : {};
  const items = Array.isArray(run.manualPrerequisites)
    ? run.manualPrerequisites
    : Array.isArray(runError.manualSteps)
      ? runError.manualSteps
      : [];
  elements.manual.hidden = items.length === 0;
  elements.manual.replaceChildren();
  if (!items.length) return;
  const title = document.createElement("h3");
  title.textContent = "Manual prerequisites";
  const list = document.createElement("ul");
  for (const item of items) {
    const li = document.createElement("li");
    li.textContent = item;
    list.append(li);
  }
  elements.manual.append(title, list);
}
function renderSteps(steps: any) {
  elements.steps.replaceChildren();
  if (!steps.length) {
    const empty = document.createElement("li");
    empty.className = "empty";
    empty.textContent = "Steps appear after the installer session initializes.";
    elements.steps.append(empty);
    return;
  }
  for (const step of steps) {
    const li = document.createElement("li");
    const content = document.createElement("div");
    const title = document.createElement("div");
    title.className = "step-title";
    title.textContent = step.label || step.title || step.id || step.key || "Step";
    const description = document.createElement("div");
    description.className = "step-description";
    description.textContent = step.description || (STEP_DESCRIPTIONS as Record<string, string>)[step.id] || "";
    content.append(title, description);
    const pill = document.createElement("span");
    pill.className = `pill ${stepClass(step.status)}`;
    pill.textContent = step.status || "pending";
    li.append(content, pill);
    const stepError = step.error && typeof step.error === "object" ? step.error : {};
    if (step.error) {
      const error = document.createElement("div");
      error.className = "step-error";
      error.textContent =
        typeof step.error === "string" ? step.error : stepError.message || "Step failed";
      li.append(error);
    }
    for (const manual of step.manualPrerequisites || stepError.manualSteps || []) {
      const note = document.createElement("div");
      note.className = "step-manual";
      note.textContent = manual;
      li.append(note);
    }
    elements.steps.append(li);
  }
}
function renderEvents(events: any) {
  elements.events.replaceChildren();
  const visible = [...events].reverse().slice(0, 24);
  if (!visible.length) {
    const empty = document.createElement("li");
    empty.className = "empty";
    empty.textContent = "No activity yet.";
    elements.events.append(empty);
    return;
  }
  for (const event of visible) {
    const li = document.createElement("li");
    const time = document.createElement("time");
    time.dateTime = event.at || "";
    time.textContent = event.at ? new Date(event.at).toLocaleTimeString() : "";
    li.append(time, document.createTextNode(event.message || event.type || "activity"));
    elements.events.append(li);
  }
}
function schedulePoll(delay: any) {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(async () => {
    try {
      updateSnapshot(await api("/api/session", { method: "GET" }));
    } catch (error) {
      showNotice(errorText(error), true);
    }
  }, delay);
}
function targetPayload() {
  return {
    accountId: elements.accountId.value.trim(),
    workerName: elements.workerName.value.trim(),
    workersSubdomain: elements.workersSubdomain.value.trim(),
    workerHost: elements.workerHost.value.trim(),
    accessEmails: elements.accessEmails.value
      .split(",")
      .map((value: any) => value.trim())
      .filter(Boolean),
  };
}

async function createSession() {
  elements.startSession.disabled = true;
  try {
    const body = await api("/api/session", { method: "POST", body: "{}" });
    updateSnapshot(body.snapshot || body);
    showNotice("Secure installer session started.");
  } catch (error) {
    elements.startSession.disabled = false;
    showNotice(errorText(error), true);
  }
}

elements.startSession.addEventListener("click", createSession);
elements.connect.addEventListener("click", async () => {
  try {
    const body = await api("/api/oauth/start", { method: "POST", body: "{}" });
    const authorizationUrl =
      typeof body.authorizationUrl === "string" ? body.authorizationUrl : body.url;
    if (typeof authorizationUrl !== "string")
      throw new Error("The installer did not return an authorization URL.");
    window.location.assign(authorizationUrl);
  } catch (error) {
    showNotice(errorText(error), true);
  }
});
elements.disconnect.addEventListener("click", async () => {
  if (!window.confirm("Disconnect Cloudflare for this installer session?")) return;
  try {
    updateSnapshot(await api("/api/disconnect", { method: "POST", body: "{}" }));
    showNotice("Cloudflare authorization was removed.");
  } catch (error) {
    showNotice(errorText(error), true);
  }
});
elements.form.addEventListener("submit", async (event: any) => {
  event.preventDefault();
  try {
    updateSnapshot(
      await api("/api/config", { method: "POST", body: JSON.stringify(targetPayload()) }),
    );
    showNotice("Target settings saved.");
  } catch (error) {
    showNotice(errorText(error), true);
  }
});
elements.loadAccounts.addEventListener("click", async () => {
  try {
    const body = await api("/api/accounts");
    elements.accountList.replaceChildren();
    for (const account of body.accounts || []) {
      const option = document.createElement("option");
      option.value = account.id;
      option.label = account.name ? `${account.name} (${account.id})` : account.id;
      elements.accountList.append(option);
    }
    showNotice(
      `Loaded ${elements.accountList.children.length} Cloudflare account${elements.accountList.children.length === 1 ? "" : "s"}.`,
    );
  } catch (error) {
    showNotice(errorText(error), true);
  }
});
async function run(wait: any) {
  try {
    const body = await api("/api/run", { method: "POST", body: JSON.stringify({ wait }) });
    updateSnapshot(body.snapshot || body);
    showNotice(
      wait ? "Installation finished its synchronous execution window." : "Installation started.",
    );
  } catch (error) {
    showNotice(errorText(error), true);
  }
}
elements.startInstall.addEventListener("click", () => run(false));
elements.retryInstall.addEventListener("click", () => run(true));
elements.startOver.addEventListener("click", async () => {
  if (!window.confirm("Start over? Existing Cloudflare resources are not deleted.")) return;
  try {
    updateSnapshot(await api("/api/start-over", { method: "POST", body: "{}" }));
    showNotice("Installer progress was reset.");
  } catch (error) {
    showNotice(errorText(error), true);
  }
});

(async function boot() {
  const params = new URLSearchParams(window.location.search);
  if (params.get("connected")) showNotice("Cloudflare connected.");
  if (params.get("oauth_error"))
    showNotice(params.get("oauth_error") || "Authorization failed", true);
  window.history.replaceState({}, "", window.location.pathname);
  try {
    const existing = await api("/api/session", { method: "GET" });
    if (existing.csrfToken && existing.session) {
      updateSnapshot(existing);
    } else {
      elements.sessionCard.hidden = false;
    }
  } catch (error) {
    elements.sessionCard.hidden = false;
    showNotice(errorText(error), true);
  }
})();
