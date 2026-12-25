import type { HTTPRequest, Page } from "@cloudflare/puppeteer";
import { redactSecrets } from "../security.js";
import { browserPageMetadataInPage } from "./browser-page.js";

export async function browserLoginCode(secret: string, now: number): Promise<string> {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bytes: number[] = [];
  let bits = 0,
    value = 0;
  for (const char of secret) {
    value = (value << 5) | alphabet.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >>> bits) & 255);
    }
  }
  const counter = new ArrayBuffer(8);
  new DataView(counter).setBigUint64(0, BigInt(Math.floor(now / 30_000)));
  const key = await crypto.subtle.importKey(
    "raw",
    Uint8Array.from(bytes),
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  const mac = new DataView(await crypto.subtle.sign("HMAC", key, counter));
  const offset = mac.getUint8(mac.byteLength - 1) & 15;
  return String((mac.getUint32(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** A null field is not part of this page: some sites ask for the username, password and code one by one. */
interface SignInFields {
  origin: string;
  username: string | null;
  password: string | null;
  code: string | null;
}

/** Returns false when the page has no such form, otherwise whether the code was part of it. */
function submitSameOriginForm({
  origin,
  username,
  password,
  code,
}: SignInFields): false | { sentCode: boolean } {
  if (location.origin !== origin) return false;
  const ready = (input: HTMLInputElement) =>
    Boolean(
      input.name &&
        !input.matches(":disabled") &&
        !input.readOnly &&
        input.getClientRects().length &&
        getComputedStyle(input).visibility === "visible",
    );
  const accepts = (input: HTMLInputElement, token: string) =>
    input.autocomplete.split(" ").includes(token);
  const passwords = Array.from(
    document.querySelectorAll<HTMLInputElement>('input[type="password"]'),
  ).filter(ready);
  if (passwords.length !== (password === null ? 0 : 1)) return false;
  // Without a password field, only an explicit username or code field marks a sign-in page.
  // A lone email field can be a newsletter form.
  const fields =
    password === null
      ? Array.from(document.querySelectorAll<HTMLInputElement>("input")).filter(
          (input) =>
            ready(input) &&
            (username === null
              ? accepts(input, "one-time-code")
              : accepts(input, "username") ||
                /^(username|user|login|identifier)$/i.test(input.name)),
        )
      : passwords;
  const field = fields[0],
    form = field?.form;
  if (fields.length !== 1 || !field || !form || field.autocomplete.includes("new-password"))
    return false;
  const action = new URL(form.getAttribute("action") || location.href, document.baseURI);
  const target =
    form.getAttribute("target") || document.querySelector("base[target]")?.getAttribute("target");
  if (
    action.origin !== origin ||
    action.username ||
    action.password ||
    form.method.toLowerCase() !== "post" ||
    (target && target.toLowerCase() !== "_self") ||
    form.matches('[enctype="text/plain"]')
  )
    return false;
  const inputs = Array.from(form.elements).filter(
    (el): el is HTMLInputElement => el instanceof HTMLInputElement && ready(el),
  );
  const loginFields = inputs.filter((input) => accepts(input, "username"));
  const fallback = inputs.filter(
    (input) =>
      input.type === "email" ||
      (input.type === "text" && /^(email|username|user|login)$/i.test(input.name)),
  );
  let users: HTMLInputElement[] = [];
  if (username !== null) {
    users = password === null ? [field] : loginFields.length ? loginFields : fallback;
    if (users.length !== 1 || users[0] === passwords[0]) return false;
  }
  const codes = code ? inputs.filter((input) => accepts(input, "one-time-code")) : [];
  if (codes.length > 1 || (codes[0] && (codes[0] === passwords[0] || codes[0] === users[0])))
    return false;
  if (username !== null && users[0]) users[0].value = username;
  if (password !== null) field.value = password;
  if (code && codes[0]) codes[0].value = code;
  try {
    HTMLFormElement.prototype.submit.call(form);
  } finally {
    if (password !== null) field.value = "";
    if (codes[0]) codes[0].value = "";
  }
  return { sentCode: codes.length === 1 };
}

/** `needs-code`: the password was accepted, and only a person can finish the code step. */
export type BrowserLoginOutcome = "signed-in" | "needs-code" | "failed";

export async function submitBrowserLogin(
  page: Pick<
    Page,
    | "url"
    | "createCDPSession"
    | "waitForNavigation"
    | "evaluate"
    | "setBypassServiceWorker"
    | "setRequestInterception"
    | "on"
    | "off"
  >,
  fields: { origin: string; username: string; password: string; code: string | null },
): Promise<BrowserLoginOutcome> {
  if (new URL(page.url()).origin !== fields.origin) return "failed";
  const client = await page.createCDPSession();
  const allowOrigin = (request: HTTPRequest) => {
    if (request.isInterceptResolutionHandled()) return;
    const allowed = URL.canParse(request.url()) && new URL(request.url()).origin === fields.origin;
    (allowed ? request.continue() : request.abort()).catch(() => undefined);
  };
  try {
    await page.setBypassServiceWorker(true);
    page.on("request", allowOrigin);
    await page.setRequestInterception(true);
    const submit = async (step: SignInFields) => {
      const { frameTree } = await client.send("Page.getFrameTree");
      const { executionContextId } = await client.send("Page.createIsolatedWorld", {
        frameId: frameTree.frame.id,
      });
      const navigation = page
        .waitForNavigation({ waitUntil: "domcontentloaded", timeout: 12_000 })
        .catch(() => null);
      const submitted = await client.send("Runtime.callFunctionOn", {
        executionContextId,
        functionDeclaration: submitSameOriginForm.toString(),
        arguments: [{ value: step }],
        returnByValue: true,
      });
      const sent = submitted.exceptionDetails
        ? false
        : (submitted.result.value as ReturnType<typeof submitSameOriginForm>);
      if (!sent) return null;
      const response = await navigation;
      return {
        ...sent,
        ok: Boolean(response?.ok() && new URL(page.url()).origin === fields.origin),
      };
    };
    const { origin, username, password, code } = fields;
    const first = await submit({ origin, username, password: null, code: null });
    if (first && !first.ok) return "failed";
    const main = await submit({ origin, username: first ? null : username, password, code });
    if (!main?.ok) return "failed";
    const last =
      code && !main.sentCode
        ? await submit({ origin, username: null, password: null, code })
        : null;
    if (last && !last.ok) return "failed";
    const shows = (selector: string) =>
      page.evaluate(
        (fieldSelector) =>
          Array.from(document.querySelectorAll(fieldSelector)).some(
            (field) => field.getClientRects().length > 0,
          ),
        selector,
      );
    // After a wrong password, some sites go back to the page that asks for the username alone.
    const usernameFields = ['[autocomplete~="username" i]', '[name="username" i]', '[name="user" i]', '[name="login" i]', '[name="identifier" i]']
      .map((field) => `input${field}:not([readonly], :disabled)`);
    if (await shows(['input[type="password"]', ...usernameFields].join(", "))) return "failed";
    if (!(await shows('input[autocomplete~="one-time-code"]'))) return "signed-in";
    // After a code was sent, the same field means that the site refused it.
    return last ? "failed" : "needs-code";
  } finally {
    try {
      await page.setRequestInterception(false);
    } finally {
      page.off("request", allowOrigin);
      await client.detach().catch(() => undefined);
    }
  }
}

export interface BrowserSecretFillTarget {
  origin: string;
  selector: string;
  label: string;
  tag: string;
  role: string;
  sensitive: boolean;
  submitLike: boolean;
}

type SecretFillPageInput = BrowserSecretFillTarget & { secret?: string; validateOnly?: boolean };

type BrowserMetadataExtractor = typeof browserPageMetadataInPage;

function fillSameOriginSecretTarget(
  payload: SecretFillPageInput,
  extractMetadata: BrowserMetadataExtractor,
): boolean {
  if (location.origin !== payload.origin) return false;
  const actual = extractMetadata({ mode: "inspect", selector: payload.selector }) as {
    visible: boolean;
    label: string;
    tag: string;
    role: string;
    sensitive: boolean;
    submitLike: boolean;
    disabled: boolean;
    labelTooLong: boolean;
  } | null;
  if (
    !actual?.visible ||
    actual.disabled ||
    actual.labelTooLong ||
    actual.label !== payload.label ||
    actual.tag !== payload.tag ||
    actual.role !== payload.role ||
    actual.sensitive !== payload.sensitive ||
    actual.submitLike !== payload.submitLike ||
    !actual.sensitive
  )
    return false;
  if (payload.validateOnly) return true;
  if (!payload.secret) return false;
  const element = document.querySelector(payload.selector);
  if (!(element instanceof HTMLInputElement) && !(element instanceof HTMLTextAreaElement))
    return false;
  const input = element as HTMLInputElement | HTMLTextAreaElement;
  if (input.disabled || input.readOnly) return false;

  const keyboardEvent = (type: string, key: string) => {
    const keyCode =
      key === "Enter"
        ? 13
        : key === "Tab"
          ? 9
          : Array.from(key).length === 1
            ? (key.toUpperCase().codePointAt(0) ?? 0)
            : 0;
    const charCode =
      type === "keypress"
        ? Array.from(key).length === 1
          ? (key.codePointAt(0) ?? keyCode)
          : keyCode
        : 0;
    const which = type === "keypress" ? charCode : keyCode;
    const init = {
      key,
      bubbles: true,
      cancelable: true,
      keyCode,
      charCode,
      which,
    } as KeyboardEventInit & {
      keyCode: number;
      charCode: number;
      which: number;
    };
    const event =
      typeof KeyboardEvent === "function" ? new KeyboardEvent(type, init) : new Event(type, init);
    Object.defineProperty(event, "key", { value: key });
    Object.defineProperty(event, "keyCode", { value: keyCode });
    Object.defineProperty(event, "charCode", { value: charCode });
    Object.defineProperty(event, "which", { value: which });
    return event;
  };
  const inputEvent = (
    type: "beforeinput" | "input",
    data: string,
    inputType: string,
    cancelable: boolean,
  ) => {
    if (typeof InputEvent === "function")
      return new InputEvent(type, { data, inputType, bubbles: true, cancelable });
    const event = new Event(type, { bubbles: true, cancelable });
    Object.defineProperty(event, "data", { value: data });
    Object.defineProperty(event, "inputType", { value: inputType });
    return event;
  };
  const writeValue = (value: string) => {
    const prototype =
      input instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(prototype, "value");
    if (descriptor?.set) descriptor.set.call(input, value);
    else input.value = value;
  };
  const selection = () => {
    const start =
      typeof input.selectionStart === "number" ? input.selectionStart : input.value.length;
    const end = typeof input.selectionEnd === "number" ? input.selectionEnd : start;
    return { start, end };
  };

  input.focus();
  if (input.value) writeValue("");
  for (const character of Array.from(payload.secret)) {
    if (!input.isConnected) return false;
    const key = character === "\n" ? "Enter" : character === "\t" ? "Tab" : character;
    if (!input.dispatchEvent(keyboardEvent("keydown", key))) return false;
    if (!input.dispatchEvent(keyboardEvent("keypress", key))) return false;
    const inputType = character === "\n" ? "insertLineBreak" : "insertText";
    if (!input.dispatchEvent(inputEvent("beforeinput", character, inputType, true))) return false;
    const { start, end } = selection();
    const next = input.value.slice(0, start) + character + input.value.slice(end);
    writeValue(next);
    if (typeof input.setSelectionRange === "function") {
      try {
        input.setSelectionRange(start + character.length, start + character.length);
      } catch {
        // Numeric and other constrained inputs expose but reject selection writes.
      }
    }
    input.dispatchEvent(inputEvent("input", character, inputType, false));
    input.dispatchEvent(keyboardEvent("keyup", key));
  }
  if (input.isConnected) input.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

function secretFillFunctionDeclaration(): string {
  return `(function(payload) { return (${fillSameOriginSecretTarget.toString()})(payload, (${browserPageMetadataInPage.toString()})); })`;
}

/**
 * Fill a masked secret without carrying it across a navigation race.
 *
 * Validation and fill use one isolated execution context, but the secret is
 * sent only after a secretless validation succeeds. A cross-document
 * navigation destroys that context before the second call; if a navigation is
 * already starting, the fill call fails instead of exposing the value to the
 * next document. The fill function revalidates origin and target atomically in
 * the isolated world, then writes through a keyboard/beforeinput/input/change
 * lifecycle. Completion of that write sequence is success; verification code
 * may legitimately clear an accepted one-time value afterwards.
 */
export async function fillBrowserSecretTarget(
  page: Pick<Page, "url" | "createCDPSession">,
  target: BrowserSecretFillTarget,
  secret: string,
): Promise<boolean> {
  if (new URL(page.url()).origin !== target.origin) return false;
  const client = await page.createCDPSession();
  try {
    const { frameTree } = await client.send("Page.getFrameTree");
    const { executionContextId } = await client.send("Page.createIsolatedWorld", {
      frameId: frameTree.frame.id,
    });
    const validated = await client.send("Runtime.callFunctionOn", {
      executionContextId,
      functionDeclaration: secretFillFunctionDeclaration(),
      arguments: [{ value: { ...target, validateOnly: true } }],
      returnByValue: true,
    });
    if (validated.result?.value !== true || validated.exceptionDetails) return false;
    const filled = await client.send("Runtime.callFunctionOn", {
      executionContextId,
      functionDeclaration: secretFillFunctionDeclaration(),
      arguments: [{ value: { ...target, secret } }],
      returnByValue: true,
    });
    return filled.result?.value === true && !filled.exceptionDetails;
  } catch {
    return false;
  } finally {
    await client.detach().catch(() => undefined);
  }
}

function base64Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

export function redactBrowserLoginOutput(text: string, values: (string | null)[]): string {
  for (const value of values) {
    if (!value) continue;
    const base64 = base64Utf8(value);
    text = text
      .replaceAll(value, "[redacted]")
      .replaceAll(encodeURIComponent(value), "[redacted]")
      .replaceAll(base64, "[redacted]")
      .replaceAll(
        base64.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, ""),
        "[redacted]",
      );
  }
  return redactSecrets(text);
}
