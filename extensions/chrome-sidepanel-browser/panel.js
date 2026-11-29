const connection = document.querySelector("#connection");
const stateText = document.querySelector("#state");
const approvals = document.querySelector("#approvals");
const stop = document.querySelector("#stop");
const connectActive = document.querySelector("#connect-active");
let observedBootId = null;
async function render() {
  const response = await chrome.runtime.sendMessage({ type: "shiba.panel.state" }).catch(() => null);
  if (response?.bootId && response.bootId !== observedBootId) {
    observedBootId = response.bootId;
    await chrome.runtime.sendMessage({ type: "shiba.panel.reconnect", nonce: crypto.randomUUID() }).catch(() => null);
  }
  connection.textContent = response?.origin ? `Connected bridge: ${response.origin}` : "Not connected. Open Shiba in this Chrome profile and use browser lookup in Chat.";
  stateText.textContent = response?.stoppedAt ? `Stopped at ${new Date(response.stoppedAt).toLocaleTimeString()}.` : "Ready. The agent cannot act without your Shiba Chat request.";
  approvals.textContent = "";
  const entries = (response?.hostApprovals ?? []).map((key) => key.split(":").pop()).filter(Boolean).sort();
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
connectActive.addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url) return;
  try {
    const url = new URL(tab.url);
    if ((url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) || url.username || url.password) return;
    await chrome.runtime.sendMessage({ type: "shiba.panel.configure", origin: url.origin });
    void render();
  } catch {}
});
stop.addEventListener("click", async () => { await chrome.runtime.sendMessage({ type: "shiba.stop" }); void render(); });
void render(); setInterval(() => void render(), 1500);
