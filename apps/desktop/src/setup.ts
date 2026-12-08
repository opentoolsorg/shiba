import type { PairResult } from "@shiba/shared";

declare const window: Window & {
  shibaSetup: { setUrl: (url: string) => Promise<PairResult | null | undefined> };
};

// Bundled setup page: the launcher's only job is choosing which Shiba server
// this window talks to. It holds no credential, opens no listener, and hands
// the choice to main through the setup-only bridge.
// Fixed copy per failure code. The shell sends an `error` sentence too, but an
// older main returns only `code`, so this table is the fallback and never
// interpolates anything the user typed.
const FAILURE_COPY = {
  url_invalid: "That is not a Shiba address. Use https:// (http://localhost only in dev).",
  url_wrong_frame: "Only the setup page can change the address.",
  pairing_busy: "A connection change is already running.",
};
const FALLBACK_COPY = "Could not save that address. Check the URL and try again.";
const params = new URLSearchParams(location.search);
const error = document.getElementById("error") as HTMLElement;
const form = document.getElementById("form") as HTMLElement;
const hosted = document.getElementById("hosted") as HTMLInputElement;
const selfHosted = document.getElementById("self-hosted") as HTMLInputElement;
const fields = document.getElementById("self-hosted-fields") as HTMLElement;
const input = document.getElementById("url") as HTMLInputElement;
const button = form.querySelector("button")!;
const buttonLabel = button.textContent;
const hostedUrl = document.getElementById("hosted-url") as HTMLElement;

// Origin main considers "the hosted product"; the page never invents one.
const hostedOrigin = params.get("hosted") || "";
if (hostedOrigin) {
  hostedUrl.textContent = hostedOrigin.replace(/^https?:\/\//, "");
} else {
  hosted.removeAttribute("checked");
  hosted.setAttribute("disabled", "disabled");
}

// Declared before the saved-URL handling below reads it.
const setError = (message: string | null) => {
  error.textContent = message;
  input.setAttribute("aria-invalid", message && selfHosted.checked ? "true" : "false");
};

const savedUrl = params.get("url") || "";
if (savedUrl && savedUrl !== hostedOrigin) {
  selfHosted.checked = true;
  input.value = savedUrl;
}
if (savedUrl === hostedOrigin && hostedOrigin) hosted.checked = true;
if (params.get("error")) setError(params.get("error"));

const syncFields = () => {
  const self = selfHosted.checked;
  fields.hidden = !self;
  input.required = self;
  if (self) input.focus();
};

selfHosted.addEventListener("change", syncFields);
hosted.addEventListener("change", syncFields);
syncFields();

// The launcher owns the https/loopback rule; the page only rejects input that
// is not an address at all, and shows main's exact error for the rest.
function parseable(value: string) {
  try {
    const url = new URL(value);
    return !url.username && !url.password;
  } catch {
    return false;
  }
}

input.addEventListener("input", () => {
  if (error.textContent) setError("");
});

// Match the browser behavior people expect: a bare host means secure HTTPS.
// Scheme-like input is left unchanged so validation can reject non-HTTP(S)
// schemes instead of hiding them inside another https:// prefix.
function normalizeServerAddress(value: string) {
  const trimmed = value.trim();
  if (/^https?:/i.test(trimmed)) return trimmed;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function bareLoopbackAddress(value: string) {
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?([/?#]|$)/i.test(value.trim());
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (button.disabled) return;
  setError("");
  if (
    selfHosted.checked &&
    bareLoopbackAddress(input.value) &&
    !/^https?:/i.test(input.value.trim())
  ) {
    setError("For a local server, include http:// or https:// before the loopback address.");
    input.focus();
    return;
  }
  const target = selfHosted.checked ? normalizeServerAddress(input.value) : hostedOrigin;
  if (!target) {
    setError("Enter the address of your Shiba server.");
    return;
  }
  if (selfHosted.checked && !parseable(target)) {
    setError("Enter the address of your Shiba server, for example https://shiba.example.com.");
    input.focus();
    return;
  }
  if (selfHosted.checked) input.value = target;
  input.disabled = true;
  button.disabled = true;
  button.textContent = "Connecting…";
  try {
    const result = await window.shibaSetup.setUrl(target);
    if (result && !result.ok) {
      setError(
        result.error || (FAILURE_COPY as Record<string, string>)[result.code] || FALLBACK_COPY,
      );
    }
  } catch (cause) {
    setError(cause instanceof Error ? cause.message : String(cause));
  } finally {
    input.disabled = false;
    button.disabled = false;
    button.textContent = buttonLabel;
  }
});
