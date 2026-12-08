import { CLICK_IGNORE_MS } from "./policy.js";
const host = new URL(location.href).searchParams.get("host") ?? "";
(document.querySelector("#host") as HTMLParagraphElement).textContent = host;
const approve = document.querySelector("#approve") as HTMLButtonElement;
const deny = document.querySelector("#deny") as HTMLButtonElement;
const shown = performance.now();
const timer = setInterval(() => {
  const left = Math.ceil((CLICK_IGNORE_MS - (performance.now() - shown)) / 100) / 10;
  if (left <= 0) { clearInterval(timer); approve.disabled = false; (document.querySelector("#count") as HTMLParagraphElement).textContent = "You can approve now."; }
  else (document.querySelector("#count") as HTMLParagraphElement).textContent = `Approval unlocks in ${left}s.`;
}, 100);
approve.addEventListener("click", async () => {
  if (performance.now() - shown < CLICK_IGNORE_MS) return;
  await chrome.runtime.sendMessage({ type: "shiba.host.approve", host });
  window.close();
});
deny.addEventListener("click", () => {
  void chrome.runtime.sendMessage({ type: "shiba.host.deny", host }).catch(() => undefined).finally(() => window.close());
});
