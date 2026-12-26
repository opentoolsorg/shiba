import type { ChromeBrowserCommandStatus } from "@shiba/shared";
import { DurableObject } from "cloudflare:workers";
import type { Browser, Page, Target } from "@cloudflare/puppeteer";
import { audit } from "../audit.js";
import type { Env } from "../env.js";
import { createExtensionSkill } from "../extension-skills-store.js";
import { getTeamWorkspaceMembership } from "../team-workspaces-store.js";
import {
  decryptSecret as decryptVaultSecret,
  encryptSecret as encryptVaultSecret,
} from "../vault.js";
import {
  type BrowserLoginScope,
  browserLoginIntent,
  browserLoginWorkspace,
  decryptBrowserLogin,
} from "./browser-logins.js";
import {
  activeFieldSensitivity,
  type BrowserRefMap,
  type BrowserRefTarget,
  type BrowserSnapshot,
  type BrowserStep,
  captureBrowserRefs,
  captureTeachTarget,
  checkForPerson,
  inspectBrowserElement,
  rejectCookieBanner,
  selectorEffectInPage,
  settleBrowserPage,
  teachSkillMarkdown,
  verifyBrowserRefTarget,
  within,
} from "./browser-page.js";
import {
  type BrowserProfileRef,
  loadBrowserProfileStates,
  normalizeBrowserProfileState,
  saveBrowserProfileState,
} from "./browser-profiles.js";
import type { BrowserCommand, BrowserControlInput, BrowserSecretKind } from "./browser-sessions.js";
import { browserCommand, secretRequestKey } from "./browser-sessions.js";
import {
  browserLoginCode,
  fillBrowserSecretTarget,
  redactBrowserLoginOutput,
  submitBrowserLogin,
  type BrowserLoginOutcome,
} from "./browser-sign-in.js";
import { assertPublicBrowserUrl, browserGuardrails, browserSite } from "./browser-url.js";

const IDLE_MS = 3 * 60_000;
/** An employee's browser waits longer when a person must come and act. Browser Rendering allows 20 minutes. */
const PERSON_WAIT_MS = 15 * 60_000;
/** A dialog that opens while nothing is connected blocks its page for good. */
const PAGE_ANSWER_MS = 10_000;
/** How long a tab can be out of Chrome's list before it counts as closed. */
const TAB_RETURN_MS = 3_000;
const APPROVAL_MS = 2 * 60_000;
const SECRET_REQUEST_MS = 2 * 60_000;
const SECRET_PURPOSE = "browser-secret";
const PAUSED = "Browser paused: a person is controlling the browser.";
const IN_USE =
  "This employee's browser is in use by another conversation. Try again in a few minutes. Do not repeat the call now.";

type SignInApproval = {
  toolCallId: string;
  actor: string;
  scope: BrowserLoginScope;
  login: NonNullable<Awaited<ReturnType<typeof browserLoginIntent>>>;
  at: number;
};

type RecordedStep = Record<string, unknown> & { kind: string; at: number };

type Session = {
  remoteId: string;
  targetId?: string;
  expiresAt: number;
  controller?: string;
  approval?: SignInApproval;
  signedIn?: SignInApproval & { usedAt: number };
  secretFills?: SecretFillRef[];
  profile?: BrowserProfileRef;
  /** The conversation that opened an employee's browser. No other one may use it. */
  owner?: string;
  profileStateDigest?: string;
  openedAt?: number;
  refs?: BrowserRefMap;
  snapshotRevision?: number;
  cookieBannerRejected?: boolean;
  recording?: { startedAt: number; actor: string; origin: string; steps: RecordedStep[] };
  origin?: string;
  site?: string;
};

type ChromeCommandState = {
  id: string;
  input: Extract<BrowserCommand, { kind: "chrome-enqueue" }>["input"];
  createdAt: number;
  expiresAt: number;
  status: ChromeBrowserCommandStatus;
  claimedAt?: number;
  result?: Extract<BrowserCommand, { kind: "chrome-result" }>["result"];
};

type ChromeRelayState = {
  actor: string;
  runId: string;
  stoppedAt?: number;
  usedReconnectNonces?: string[];
  // Cancel may reach the relay before an interrupted enqueue, so keep its id until expiry.
  cancelledEnqueueIds?: Array<{ id: string; expiresAt: number }>;
  commands: ChromeCommandState[];
};

type SecretRequest = {
  actor: string;
  browserKey: string;
  toolCallId: string;
  origin: string;
  label: string;
  ref: string;
  secretKind: BrowserSecretKind;
  status: "pending" | "supplied";
  ciphertext?: string;
  expiresAt: number;
};

type SecretFillRef = {
  actor: string;
  toolCallId: string;
  origin: string;
  ciphertext: string;
};

const CHROME_COMMAND_TTL_MS = 120_000;
const CHROME_RESULT_TTL_MS = 2 * 60_000;

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

class BrowserCommandError extends Error {}

function pageUrl(page: Page): URL {
  return assertPublicBrowserUrl(page.url());
}

async function browserTargetId(target: Target): Promise<string> {
  const client = await target.createCDPSession();
  try {
    return (await client.send("Target.getTargetInfo")).targetInfo.targetId;
  } finally {
    await client.detach().catch(() => undefined);
  }
}

/** An open dialog blocks each later command. No person can see it here, so it gets the safe answer. */
function answerDialogs(page: Page) {
  page.on("dialog", (dialog) => {
    const answer = dialog.type() === "beforeunload" ? dialog.accept() : dialog.dismiss();
    answer.catch(() => undefined);
  });
}

/** A page that did not load, such as Chrome's error page, has no public address to show. */
function publicPageUrl(page: Page): URL | null {
  try {
    return pageUrl(page);
  } catch {
    return null;
  }
}

function displayUrl(page: Page, session: Session, secrets: string[] = []): string {
  const url = pageUrl(page);
  return session.signedIn || session.secretFills?.length
    ? url.origin
    : redactBrowserLoginOutput(`${url.origin}${url.pathname}`, secrets);
}

async function cookieStateDigest(cookies: unknown): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(cookies)),
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function secretAad(actor: string, toolCallId: string, origin: string) {
  return {
    aad: new TextEncoder().encode(JSON.stringify([SECRET_PURPOSE, actor, toolCallId, origin])),
  };
}

function validSecretRequestId(value: string): boolean {
  return /^[A-Za-z0-9_-]{6,128}$/.test(value);
}

export class BrowserSession extends DurableObject<Env> {
  private pending: Promise<unknown> = Promise.resolve();
  private exactRefLabels = new Map<string, string>();
  /** The connection of the command that runs now. Browser Rendering allows one at a time, so Stop uses it too. */
  private connection?: Browser;

  private serial<T>(execute: () => Promise<T>): Promise<T> {
    const result = this.pending.then(execute);
    this.pending = result.catch(() => undefined);
    return result;
  }

  async fetch(request: Request): Promise<Response> {
    if (request.method !== "POST" || new URL(request.url).pathname !== "/command")
      return json({ error: "Not found." }, 404);
    const { owner, ...command } = await request.json<BrowserCommand & { owner?: string }>();
    const run = async () => {
      try {
        return await this.execute(command as BrowserCommand, owner);
      } catch (error) {
        return json(
          {
            error:
              error instanceof BrowserCommandError
                ? error.message
                : "Browser action failed. Try opening the page again.",
          },
          409,
        );
      }
    };
    // A page can hold a command for minutes, so Stop does not wait for it. It closes the browser under the command.
    const stop = command.kind === "control" && command.control.action === "stop";
    if (stop && (await this.ctx.storage.get("session"))) return run();
    return this.serial(run);
  }

  alarm(): Promise<void> {
    return this.serial(async () => {
      const secret = await this.ctx.storage.get<SecretRequest>("secret-request");
      if (secret && secret.expiresAt <= Date.now()) await this.ctx.storage.delete("secret-request");
      const session = await this.ctx.storage.get<Session>("session");
      if (!session) return;
      if (session.expiresAt > Date.now()) await this.ctx.storage.setAlarm(session.expiresAt);
      else await this.close(session);
    });
  }

  private async connectBrowser(remoteId: string): Promise<Browser> {
    if (!this.env.BROWSER) throw new BrowserCommandError("Browser Rendering is not configured.");
    const { default: puppeteer } = await import("@cloudflare/puppeteer");
    this.connection = await puppeteer.connect(this.env.BROWSER, remoteId);
    return this.connection;
  }

  private async disconnect(browser: Browser | undefined) {
    this.connection = undefined;
    await browser?.disconnect().catch(() => undefined);
  }

  /** A person who controls an employee's browser gets the long wait. Use never makes a wait shorter. */
  private deadline(session: Session): number {
    const wait = session.profile && session.controller ? PERSON_WAIT_MS : IDLE_MS;
    return Math.max(session.expiresAt, Date.now() + wait);
  }

  private async save(session: Session, expiresAt = session.expiresAt) {
    if (expiresAt !== session.expiresAt) await this.ctx.storage.setAlarm(expiresAt);
    // Stop can close the browser while a command runs. That command must not bring the session back.
    const stored = await this.ctx.storage.get<Session>("session");
    if (stored?.remoteId !== session.remoteId)
      throw new BrowserCommandError("The browser was stopped.");
    await this.ctx.storage.put("session", { ...session, expiresAt });
  }

  private async close(session: Session, browser?: Browser) {
    this.exactRefLabels.clear();
    await this.ctx.storage.put("closed", true);
    await this.ctx.storage.delete("session");
    try {
      const connection = browser ?? this.connection ?? (await this.connectBrowser(session.remoteId));
      await connection.close().catch(() => connection.disconnect().catch(() => undefined));
    } catch {
      // Browser Rendering independently expires disconnected sessions.
    }
  }

  private async receipt(actor: string, runId: string, event: string) {
    if (!this.env.AGENT_AUDIT) return;
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(JSON.stringify([runId, event])),
    );
    await audit(
      { AGENT_AUDIT: this.env.AGENT_AUDIT },
      {
        principal: actor,
        tool: event,
        outcome: "ok",
        detail: `thread:${runId}`,
        argsHash: Array.from(new Uint8Array(digest), (byte) =>
          byte.toString(16).padStart(2, "0"),
        ).join(""),
      },
    );
  }

  private state(session: Session, actor: string) {
    return session.controller
      ? {
          state: "paused",
          controlling: session.controller === actor,
          ...(session.recording ? { recording: true } : {}),
        }
      : { state: "live", ...(session.recording ? { recording: true } : {}) };
  }

  private async redactionSecrets(session: Session): Promise<string[]> {
    return [
      ...(session.signedIn ? await this.activeSecrets(session.signedIn) : []),
      ...(await this.ephemeralSecrets(session)),
    ].filter((value): value is string => Boolean(value));
  }

  private async ephemeralSecrets(session: Session): Promise<string[]> {
    const fills = session.secretFills ?? [];
    const values: string[] = [];
    for (const fill of fills) {
      values.push(
        await decryptVaultSecret(
          fill.ciphertext,
          this.env,
          SECRET_PURPOSE,
          secretAad(fill.actor, fill.toolCallId, fill.origin),
        ),
      );
    }
    return values;
  }

  private async snapshot(session: Session, page: Page, settled: boolean): Promise<BrowserSnapshot> {
    const secrets = await this.redactionSecrets(session);
    const redact = (text: string) => redactBrowserLoginOutput(text, secrets);
    const revision = (session.snapshotRevision ?? 0) + 1;
    const captured = await captureBrowserRefs(page, revision, redact);
    this.exactRefLabels = new Map(Object.entries(captured.exactLabels));
    session.snapshotRevision = revision;
    session.refs = captured.refs;
    const url = displayUrl(page, session, secrets);
    const { botCheck, signIn } = await checkForPerson(page, captured.person);
    const snapshot: BrowserSnapshot = {
      url,
      title: captured.snapshot.title,
      text: captured.snapshot.text.replace(/\s+/g, " ").trim().slice(0, 12_000),
      revision,
      settled,
      cookieBannerRejected: Boolean(session.cookieBannerRejected),
      botCheck,
      elements: captured.snapshot.elements,
    };
    if (session.profile && (botCheck.takeoverRecommended || signIn)) {
      snapshot.needsPerson = botCheck.takeoverRecommended ? "human check" : "sign-in";
      session.expiresAt = Date.now() + PERSON_WAIT_MS;
    }
    return snapshot;
  }

  private async persistProfileState(session: Session, page: Page) {
    if (!session.profile || !this.env.AGENT_AUDIT) return;
    const origin = publicPageUrl(page)?.origin;
    if (!origin?.startsWith("https:")) return;
    // A person's Google or Microsoft session must not become the employee's own sign-in.
    if (session.site && browserSite(new URL(origin).hostname) !== session.site) return;
    if (typeof page.cookies !== "function") return;
    const cookies = await page.cookies(origin).catch(() => null);
    if (!cookies) return;
    const state = normalizeBrowserProfileState(origin, cookies);
    if (!state) return;
    const digest = await cookieStateDigest(state.cookies);
    if (digest === session.profileStateDigest) return;
    if (
      await saveBrowserProfileState(
        { ...this.env, AGENT_AUDIT: this.env.AGENT_AUDIT },
        session.profile,
        state,
        session.openedAt ?? 0,
      )
    ) {
      session.profileStateDigest = digest;
    }
  }

  private async restoreProfileState(session: Session, page: Page, origin: string) {
    if (!session.profile || !this.env.AGENT_AUDIT || !origin.startsWith("https:")) return;
    // A sign-in can end on another address of the site, and its cookies are saved under that one.
    const states = await loadBrowserProfileStates(
      { ...this.env, AGENT_AUDIT: this.env.AGENT_AUDIT },
      session.profile,
      origin,
    );
    const cookies = states.flatMap((state) => state.cookies);
    if (!cookies.length || typeof page.setCookie !== "function") return;
    await page.setCookie(...cookies);
    const opened = states.find((state) => state.origin === origin);
    if (opened) session.profileStateDigest = await cookieStateDigest(opened.cookies);
  }

  private resolveRef(
    session: Session,
    ref: string | undefined,
    selector: string | undefined,
  ): BrowserRefTarget {
    if (ref) {
      const target = session.refs?.targets[ref];
      if (!target || session.refs?.revision !== session.snapshotRevision) {
        throw new BrowserCommandError(
          "That browser element reference is stale. Capture a fresh browser_snapshot.",
        );
      }
      return target;
    }
    if (!selector)
      throw new BrowserCommandError(
        "Choose a CSS selector or a fresh browser snapshot element reference.",
      );
    return { selector, tag: "", role: "", label: "", sensitive: false, submitLike: false };
  }

  private assertRefAction(
    target: { sensitive: boolean; submitLike: boolean },
    approved: boolean | undefined,
  ) {
    if (target.sensitive)
      throw new BrowserCommandError(
        "Credential fields require saved sign-in or direct human takeover.",
      );
    if (target.submitLike && !approved)
      throw new BrowserCommandError("Submit-like browser actions require human approval.");
  }

  /** An employee's click has its own approval level, so this covers Chat and `/mcp`. */
  private async assertSelectorAction(
    session: Session,
    page: Page,
    command: { kind: "click" | "type"; selector?: string; approved?: boolean },
  ) {
    if (!command.selector || command.approved || session.profile) return;
    const effect = await page.evaluate(selectorEffectInPage, command.selector).catch(() => null);
    if (!effect)
      throw new BrowserCommandError("No element on this page matches that CSS selector.");
    if (command.kind === "click" ? effect.submitsForm : effect.credential)
      throw new BrowserCommandError(
        "This element needs human approval. In dashboard Chat, use its browser_snapshot reference, so that the person can approve.",
      );
  }

  private async assertFreshRef(
    session: Session,
    page: Page,
    target: BrowserRefTarget,
  ): Promise<string> {
    const expectedLabel = target.ref ? this.exactRefLabels.get(target.ref) : undefined;
    if (
      expectedLabel === undefined ||
      !(await verifyBrowserRefTarget(page, target, expectedLabel))
    ) {
      throw new BrowserCommandError(
        "That browser element changed after the snapshot. Capture a fresh browser_snapshot.",
      );
    }
    return expectedLabel;
  }

  /**
   * Clicks, or types when there is text. The check and the action use one element,
   * so the page cannot swap it between them. An approval never covers a password.
   */
  private async act(page: Page, selector: string, approved: boolean | undefined, text?: string) {
    const element = await page.$(selector);
    if (!element) throw new BrowserCommandError("No element on the page matches that selector.");
    const check = async () => {
      const found = await inspectBrowserElement(page, element, selector);
      this.assertRefAction({ sensitive: found.credential, submitLike: found.submits }, approved);
      return found;
    };
    try {
      await check();
      if (text === undefined) return await element.click();
      // Some fields turn into a password field on focus. A page in the background gets that event
      // only with the first key, so bring it to the front before the check.
      await page.emulateFocusedPage(true);
      await element.focus();
      if (!(await check()).focused)
        throw new BrowserCommandError("That element does not take text. Choose the field itself.");
      await page.keyboard.type(text);
    } finally {
      await element.dispose().catch(() => undefined);
    }
  }

  private async actOnSteps(session: Session, page: Page, steps: BrowserStep[], approved?: boolean) {
    if (session.signedIn)
      throw new BrowserCommandError("Batch browser actions are disabled after saved sign-in.");
    if (session.secretFills?.length)
      throw new BrowserCommandError("Batch browser actions are disabled after credential use.");
    const results: Array<Record<string, unknown>> = [];
    for (const step of steps) {
      if (step.kind === "wait") {
        await new Promise((resolve) => setTimeout(resolve, step.ms));
        results.push({ kind: "wait", ok: true });
        continue;
      }
      if (step.kind === "key") {
        await page.keyboard.press(step.key);
        results.push({ kind: "key", key: step.key, ok: true });
        continue;
      }
      const target = this.resolveRef(session, step.ref, undefined);
      this.assertRefAction(target, approved);
      await this.assertFreshRef(session, page, target);
      await this.act(page, target.selector, approved, step.kind === "type" ? step.text : undefined);
      results.push({ kind: step.kind, ref: step.ref, ok: true });
      await settleBrowserPage(page, 1500);
    }
    return results;
  }

  private async recordInput(
    session: Session,
    page: Page,
    input: BrowserControlInput,
    preClick?: { label: string; role: string; sensitive: boolean } | null,
    preActive?: { sensitive: boolean; label: string },
  ) {
    if (!session.recording) return;
    const at = Date.now();
    if (input.kind === "click") {
      const target =
        preClick === undefined ? await captureTeachTarget(page, input.x, input.y) : preClick;
      session.recording.steps.push({
        kind: "click",
        at,
        x: input.x,
        y: input.y,
        ...(target
          ? { label: target.sensitive ? "a sensitive field" : target.label, role: target.role }
          : {}),
      });
    } else if (input.kind === "scroll") {
      session.recording.steps.push({
        kind: "scroll",
        at,
        deltaX: input.deltaX,
        deltaY: input.deltaY,
      });
    } else if (input.kind === "key") {
      session.recording.steps.push({ kind: "key", at, key: input.key });
    } else {
      const active = preActive ?? { sensitive: true, label: "" };
      const masked = Boolean(session.signedIn || active.sensitive);
      session.recording.steps.push({
        kind: "text",
        at,
        masked,
        ...(active.label ? { label: active.label } : {}),
        ...(masked ? {} : { text: input.text }),
      });
    }
    if (session.recording.steps.length > 200)
      session.recording.steps.splice(0, session.recording.steps.length - 200);
  }

  private async finishRecording(session: Session, actor: string) {
    const recording = session.recording;
    if (!recording || recording.actor !== actor)
      throw new BrowserCommandError("No browser demonstration is recording for this operator.");
    session.recording = undefined;
    if (!recording.steps.length) return { recording: false, steps: 0, discarded: true };
    if (!this.env.AGENT_AUDIT) throw new BrowserCommandError("Skill storage is unavailable.");
    const origin = recording.origin;
    const instructions = teachSkillMarkdown({ origin, steps: recording.steps });
    const skillId = await createExtensionSkill(
      { AGENT_AUDIT: this.env.AGENT_AUDIT },
      "self-hosted",
      actor,
      {
        name: `Browser demonstration ${new Date(recording.startedAt).toISOString().slice(0, 10)}`,
        description: "Draft browser workflow recorded from human takeover with secret masking.",
        instructions,
        enabled: false,
      },
    );
    return { recording: false, steps: recording.steps.length, skillId, instructions };
  }

  private async open(
    command: Extract<BrowserCommand, { kind: "open" }>,
    owner: string | undefined,
    existing?: Session,
  ) {
    if (!this.env.BROWSER) throw new BrowserCommandError("Browser Rendering is not configured.");
    let target: URL;
    try {
      target = assertPublicBrowserUrl(command.url);
    } catch {
      throw new BrowserCommandError("Enter a public HTTP or HTTPS URL.");
    }
    if (existing) await this.close(existing);

    const { default: puppeteer } = await import("@cloudflare/puppeteer");
    const openedAt = Date.now();
    const expiresAt = openedAt + IDLE_MS;
    const { sessionId: remoteId } = await puppeteer.acquire(this.env.BROWSER, {
      keep_alive: (command.profile ? PERSON_WAIT_MS : IDLE_MS) + 30_000,
      guardrails: browserGuardrails(target.hostname),
    });
    const session: Session = {
      remoteId,
      openedAt,
      expiresAt,
      origin: target.origin,
      site: browserSite(target.hostname),
      ...(command.profile ? { profile: command.profile, ...(owner ? { owner } : {}) } : {}),
    };
    let browser: Browser | undefined;
    try {
      await this.ctx.storage.setAlarm(expiresAt);
      await this.ctx.storage.put("session", session);
      browser = await this.connectBrowser(remoteId);
      const page = (await browser.pages())[0] ?? (await browser.newPage());
      answerDialogs(page);
      session.targetId = await browserTargetId(page.target());
      await this.save(session);
      await this.restoreProfileState(session, page, target.origin);
      await page.goto(target.href, { waitUntil: "domcontentloaded", timeout: 20_000 });
      const settled = await settleBrowserPage(page);
      if (!session.cookieBannerRejected && (await rejectCookieBanner(page))) {
        session.cookieBannerRejected = true;
        await settleBrowserPage(page, 1200);
      }
      const snapshot = await this.snapshot(session, page, settled);
      await this.save(session);
      return json({ sessionId: command.runId, url: snapshot.url, title: snapshot.title, snapshot });
    } catch (error) {
      await this.close(session, browser);
      throw error;
    } finally {
      await this.disconnect(browser);
    }
  }

  private async browserPage(session: Session, command: BrowserCommand): Promise<Response> {
    let browser: Browser;
    try {
      browser = await this.connectBrowser(session.remoteId);
    } catch {
      if (command.kind === "frame" && this.env.BROWSER) {
        const { default: puppeteer } = await import("@cloudflare/puppeteer");
        const active = await puppeteer.sessions(this.env.BROWSER).catch(() => null);
        if (active && !active.some((browser) => browser.sessionId === session.remoteId)) {
          await this.close(session);
          return json({ state: "closed" });
        }
        return json(this.state(session, command.actor));
      }
      throw new BrowserCommandError(
        "Could not reconnect to the browser. Try again or open a new page.",
      );
    }
    try {
      let page: Page | undefined;
      // Chrome does not list a tab while its page changes, so one look is not enough to say that it is gone.
      const target =
        session.targetId &&
        (await browser
          .waitForTarget(
            async (tab) =>
              tab.type() === "page" &&
              (await browserTargetId(tab).catch(() => undefined)) === session.targetId,
            { timeout: TAB_RETURN_MS },
          )
          .catch(() => undefined));
      if (target) {
        const found = await within(
          target.page().catch(() => null),
          PAGE_ANSWER_MS,
        );
        if (found === undefined)
          throw new BrowserCommandError(
            "The page does not answer. Stop the browser, then open the page again.",
          );
        page = found ?? undefined;
      }
      if (!page) {
        await this.close(session, browser);
        if (command.kind === "frame") return json({ state: "closed" });
        throw new BrowserCommandError("The browser tab was closed.");
      }
      answerDialogs(page);
      if (session.signedIn) {
        const { login, scope } = session.signedIn;
        const current = await browserLoginIntent(this.env, scope, login.id);
        const origin = publicPageUrl(page)?.origin;
        if (
          current?.revision !== login.revision ||
          current.origin !== login.origin ||
          origin !== login.origin ||
          !(await this.canUseLogin(session.signedIn))
        ) {
          await this.close(session, browser);
          if (command.kind === "frame") return json({ state: "closed" });
          throw new BrowserCommandError(
            "The signed-in browser no longer matches its login, origin or permissions and was closed.",
          );
        }
      }
      session.origin = publicPageUrl(page)?.origin ?? session.origin;
      switch (command.kind) {
        case "frame": {
          const viewport = page.viewport();
          if (!viewport)
            throw new BrowserCommandError("The current browser viewport is unavailable.");
          // The person must still be able to stop or hand back here. A page on a private address stays unseen.
          const shown = publicPageUrl(page);
          const hidden = !shown && /^https?:/i.test(page.url());
          const image = hidden ? undefined : await page.screenshot({ encoding: "base64", type: "png" });
          return json({
            ...this.state(session, command.actor),
            url: shown ? displayUrl(page, session, await this.redactionSecrets(session)) : "",
            ...(image ? { image } : {}),
            width: viewport.width,
            height: viewport.height,
          });
        }
        case "read": {
          const secrets = await this.redactionSecrets(session);
          const text = await page.evaluate(() =>
            (
              (document.querySelector("article") ?? document.querySelector("main") ?? document.body)
                ?.textContent ?? ""
            ).slice(0, 24_000),
          );
          const title = await page.title();
          return json({
            text: redactBrowserLoginOutput(text, secrets)
              .replace(/\s+/g, " ")
              .trim()
              .slice(0, 12_000),
            title: redactBrowserLoginOutput(title, secrets),
            url: displayUrl(page, session, secrets),
          });
        }
        case "snapshot": {
          const snapshot = await this.snapshot(session, page, false);
          await this.save(session);
          return json({ snapshot });
        }
        case "validate-secret-target": {
          if (pageUrl(page).origin !== command.origin)
            throw new BrowserCommandError(
              "The current page does not match the secret's exact HTTPS origin.",
            );
          const target = this.resolveRef(session, command.ref, undefined);
          if (!target.sensitive)
            throw new BrowserCommandError(
              "Choose a sensitive password, code, card, or secret field for a masked secret fill.",
            );
          return json({ ok: true });
        }
        case "fill-secret": {
          const described = await browserCommand<{
            fill: { actor: string; toolCallId: string; origin: string; ref: string; label: string };
          }>(this.env, secretRequestKey(command.toolCallId), {
            kind: "secret-describe",
            browserKey: command.browserKey,
            toolCallId: command.toolCallId,
          });
          if (described.fill.actor !== command.actor)
            throw new BrowserCommandError("Secret request not found.");
          if (pageUrl(page).origin !== described.fill.origin)
            throw new BrowserCommandError(
              "The current page does not match the secret's exact HTTPS origin.",
            );
          const target = this.resolveRef(session, described.fill.ref, undefined);
          if (!target.sensitive)
            throw new BrowserCommandError("The requested target is not a sensitive field.");
          const expectedLabel = await this.assertFreshRef(session, page, target);
          const taken = await browserCommand<{
            secret: string;
            fill: SecretFillRef & { ref: string; label: string };
          }>(this.env, secretRequestKey(command.toolCallId), {
            kind: "secret-take",
            browserKey: command.browserKey,
            toolCallId: command.toolCallId,
          });
          session.secretFills = [
            ...(session.secretFills ?? []),
            {
              actor: taken.fill.actor,
              toolCallId: taken.fill.toolCallId,
              origin: taken.fill.origin,
              ciphertext: taken.fill.ciphertext,
            },
          ];
          await this.save(session);
          const filled = await fillBrowserSecretTarget(
            page,
            {
              origin: taken.fill.origin,
              selector: target.selector,
              label: expectedLabel,
              tag: target.tag,
              role: target.role,
              sensitive: target.sensitive,
              submitLike: target.submitLike,
            },
            taken.secret,
          );
          if (!filled)
            throw new BrowserCommandError(
              "That browser element changed after the snapshot. Capture a fresh browser_snapshot.",
            );
          session.snapshotRevision = 0;
          session.refs = undefined;
          this.exactRefLabels.clear();
          const settled = await settleBrowserPage(page, 1000);
          const snapshot = await this.snapshot(session, page, settled);
          await this.persistProfileState(session, page);
          await this.save(session);
          return json({
            filled: true,
            origin: taken.fill.origin,
            label: redactBrowserLoginOutput(taken.fill.label, [taken.secret]),
            snapshot,
          });
        }
        case "steps": {
          const results = await this.actOnSteps(session, page, command.steps, command.approved);
          const settled = await settleBrowserPage(page, 1500);
          const snapshot = await this.snapshot(session, page, settled);
          await this.persistProfileState(session, page);
          await this.save(session);
          return json({ results, snapshot });
        }
        case "click": {
          const target = this.resolveRef(session, command.ref, command.selector);
          this.assertRefAction(target, command.approved);
          if (command.ref) await this.assertFreshRef(session, page, target);
          await this.assertSelectorAction(session, page, command);
          const selector = target.selector;
          await this.act(page, selector, command.approved);
          const settled = await settleBrowserPage(page, 1500);
          const snapshot = await this.snapshot(session, page, settled);
          await this.persistProfileState(session, page);
          await this.save(session);
          return json({
            clicked: true,
            selector,
            ...(command.ref ? { ref: command.ref } : {}),
            snapshot,
          });
        }
        case "type": {
          const target = this.resolveRef(session, command.ref, command.selector);
          this.assertRefAction(target, command.approved);
          if (command.ref) await this.assertFreshRef(session, page, target);
          await this.assertSelectorAction(session, page, command);
          const selector = target.selector;
          await this.act(page, selector, command.approved, command.text);
          const settled = await settleBrowserPage(page, 1000);
          const snapshot = await this.snapshot(session, page, settled);
          await this.persistProfileState(session, page);
          await this.save(session);
          return json({
            typed: true,
            selector,
            ...(command.ref ? { ref: command.ref } : {}),
            snapshot,
          });
        }
        case "screenshot": {
          if (session.signedIn)
            throw new BrowserCommandError(
              "Agent screenshots are disabled after saved sign-in. Use the private Browser panel.",
            );
          if (session.secretFills?.length)
            throw new BrowserCommandError(
              "Agent screenshots are disabled after credential use. Use the private Browser panel.",
            );
          const bucket = this.env.FILES ?? this.env.ARTIFACTS;
          if (!bucket) throw new BrowserCommandError("Output storage is not configured.");
          const png = await page.screenshot({ type: "png" });
          const key = `outputs/${encodeURIComponent(command.runId)}/browser-${Date.now()}.png`;
          await bucket.put(key, png, {
            httpMetadata: { contentType: "image/png" },
            customMetadata: { kind: "output", runId: command.runId },
          });
          return json({ key, url: null, bytes: png.byteLength });
        }
        case "control": {
          if (command.control.action === "handback") {
            await this.persistProfileState(session, page);
            await this.save(session);
            return json(this.state(session, command.actor));
          }
          if (command.control.action !== "input") break;
          const input = command.control.input;
          const preClick =
            input.kind === "click" ? await captureTeachTarget(page, input.x, input.y) : undefined;
          const preActive = input.kind === "text" ? await activeFieldSensitivity(page) : undefined;
          if (input.kind === "click" || input.kind === "scroll") {
            const viewport = page.viewport();
            if (!viewport || input.x >= viewport.width || input.y >= viewport.height)
              throw new BrowserCommandError("Input is outside the browser viewport.");
            if (input.kind === "click") await page.mouse.click(input.x, input.y);
            else {
              await page.mouse.move(input.x, input.y);
              await page.mouse.wheel({ deltaX: input.deltaX, deltaY: input.deltaY });
            }
          } else if (input.kind === "text") await page.keyboard.sendCharacter(input.text);
          else await page.keyboard.press(input.key);
          await this.recordInput(session, page, input, preClick, preActive);
          await this.persistProfileState(session, page);
          await this.save(session);
          return json(this.state(session, command.actor));
        }
        case "prepare-sign-in": {
          if (session.signedIn)
            throw new BrowserCommandError("Open a new browser before using another saved login.");
          const workspace = this.env.AGENT_AUDIT
            ? await browserLoginWorkspace(this.env.AGENT_AUDIT, command.loginId)
            : null;
          const scope: BrowserLoginScope = workspace
            ? { kind: "workspace", id: workspace }
            : { kind: "personal", id: command.actor };
          const access = { actor: command.actor, scope };
          if (!(await this.canUseLogin(access)))
            throw new BrowserCommandError("Saved login is unavailable in this scope.");
          const login = await browserLoginIntent(this.env, scope, command.loginId);
          if (!login) throw new BrowserCommandError("Saved login is unavailable in this scope.");
          if (pageUrl(page).origin !== login.origin)
            throw new BrowserCommandError("Saved login does not match the current page origin.");
          if (session.approval?.toolCallId !== command.toolCallId) {
            const attempts = (
              (await this.ctx.storage.get<Array<{ id: string; at: number }>>("sign-in-attempts")) ??
              []
            ).filter((attempt) => attempt.at > Date.now() - 24 * 60 * 60_000);
            if (attempts.some((attempt) => attempt.id === command.toolCallId)) {
              throw new BrowserCommandError(
                "This approval no longer applies. Ask for a new saved sign-in.",
              );
            }
            if (attempts.length >= 64)
              throw new BrowserCommandError("Too many saved sign-in requests in this thread.");
            await this.ctx.storage.put("sign-in-attempts", [
              ...attempts,
              { id: command.toolCallId, at: Date.now() },
            ]);
            await this.save({
              ...session,
              approval: { ...access, login, toolCallId: command.toolCallId, at: Date.now() },
            });
          }
          return json({ pending: true });
        }
        case "sign-in": {
          const approval = session.approval;
          if (
            !approval ||
            approval.toolCallId !== command.toolCallId ||
            approval.actor !== command.actor ||
            approval.login.id !== command.loginId ||
            Date.now() - approval.at > APPROVAL_MS
          ) {
            throw new BrowserCommandError(
              "Saved sign-in requires a fresh human approval for this browser session.",
            );
          }
          if (!(await this.canUseLogin(approval)))
            throw new BrowserCommandError("Saved login is unavailable in this scope.");
          if (pageUrl(page).origin !== approval.login.origin)
            throw new BrowserCommandError("Saved login does not match the current page origin.");
          const credentials =
            this.env.AGENT_AUDIT &&
            (await decryptBrowserLogin(
              { ...this.env, AGENT_AUDIT: this.env.AGENT_AUDIT },
              approval.scope,
              approval.login,
            ));
          if (!credentials)
            throw new BrowserCommandError(
              "Saved login changed after approval. Request a new approval.",
            );
          const usedAt = Date.now();
          const { origin } = approval.login;
          session.approval = undefined;
          session.signedIn = { ...approval, usedAt };
          session.snapshotRevision = 0;
          session.refs = undefined;
          this.exactRefLabels.clear();
          await this.save(session);
          let outcome: BrowserLoginOutcome = "failed";
          let code: string | null = null;
          try {
            code = credentials.totpSecret
              ? await browserLoginCode(credentials.totpSecret, usedAt)
              : null;
            outcome = await submitBrowserLogin(page, {
              origin,
              username: credentials.username,
              password: credentials.password,
              code,
            });
          } catch {
            // Never return browser/CDP errors from a request that carries plaintext.
          }
          if (outcome === "failed") await this.close(session, browser);
          else {
            if (outcome === "signed-in") await this.persistProfileState(session, page);
            await this.save(session);
          }
          return json({
            signedIn: outcome === "signed-in",
            ...(outcome === "needs-code" ? { needsCode: true } : {}),
            url: origin,
            loginLabel: redactBrowserLoginOutput(credentials.label, [
              credentials.password,
              credentials.totpSecret,
              code,
            ]),
          });
        }
      }
      throw new BrowserCommandError("Unsupported browser command.");
    } finally {
      await this.disconnect(browser);
    }
  }

  private async executeSecret(
    command: Extract<BrowserCommand, { kind: `secret-${string}` }>,
  ): Promise<Response> {
    if (!validSecretRequestId(command.toolCallId))
      throw new BrowserCommandError("Secret request not found.");
    const now = Date.now();
    let request = await this.ctx.storage.get<SecretRequest>("secret-request");
    if (request && request.expiresAt <= now) {
      await this.ctx.storage.delete("secret-request");
      request = undefined;
    }
    if (command.kind === "secret-prepare") {
      if (request) throw new BrowserCommandError("Secret request not found.");
      const origin = assertPublicBrowserUrl(command.origin).origin;
      if (
        new URL(origin).protocol !== "https:" ||
        !command.label.trim() ||
        command.label.length > 120
      )
        throw new BrowserCommandError("Invalid secret request.");
      request = {
        actor: command.actor,
        browserKey: command.browserKey,
        toolCallId: command.toolCallId,
        origin,
        label: command.label.trim(),
        ref: command.ref,
        secretKind: command.secretKind,
        status: "pending",
        expiresAt: now + SECRET_REQUEST_MS,
      };
      await this.ctx.storage.put("secret-request", request);
      await this.ctx.storage.setAlarm(request.expiresAt);
      return json({ ok: true });
    }
    if (!request || request.toolCallId !== command.toolCallId) {
      if (command.kind === "secret-cancel") return json({ ok: true, alreadyCancelled: true });
      throw new BrowserCommandError("Secret request not found or expired.");
    }
    if (command.kind === "secret-submit") {
      if (request.actor !== command.actor)
        throw new BrowserCommandError("Secret request not found.");
      if (!command.secret || command.secret.length > 4096)
        throw new BrowserCommandError("Enter the requested secret.");
      const ciphertext = await encryptVaultSecret(
        command.secret,
        this.env,
        SECRET_PURPOSE,
        secretAad(request.actor, request.toolCallId, request.origin),
      );
      await this.ctx.storage.put("secret-request", { ...request, status: "supplied", ciphertext });
      return json({ ok: true });
    }
    if (command.kind === "secret-cancel") {
      if (request.actor !== command.actor)
        throw new BrowserCommandError("Secret request not found.");
      await this.ctx.storage.delete("secret-request");
      return json({ ok: true });
    }
    if (request.browserKey !== command.browserKey)
      throw new BrowserCommandError("The requested secret was not supplied or expired.");
    const fill = {
      actor: request.actor,
      toolCallId: request.toolCallId,
      origin: request.origin,
      ref: request.ref,
      label: request.label,
    };
    if (command.kind === "secret-describe") return json({ fill });
    if (request.status !== "supplied" || !request.ciphertext) {
      throw new BrowserCommandError("The requested secret was not supplied or expired.");
    }
    const ciphertext = request.ciphertext;
    const secret = await decryptVaultSecret(
      ciphertext,
      this.env,
      SECRET_PURPOSE,
      secretAad(request.actor, request.toolCallId, request.origin),
    );
    await this.ctx.storage.delete("secret-request");
    return json({ secret, fill: { ...fill, ciphertext } });
  }

  private async readChromeRelay(runId: string): Promise<ChromeRelayState> {
    const now = Date.now();
    const empty: ChromeRelayState = { actor: "", runId, commands: [] };
    const stored = await this.ctx.storage.get<ChromeRelayState>("chrome-relay");
    const relay = stored && stored.runId === runId ? stored : empty;
    const commands = relay.commands
      .filter((command) => {
        if (
          (command.status === "done" || command.status === "cancelled") &&
          command.createdAt + CHROME_RESULT_TTL_MS < now
        )
          return false;
        if (
          (command.status === "pending" || command.status === "claimed") &&
          command.expiresAt <= now
        )
          return true;
        return command.status !== "expired" || command.createdAt + CHROME_RESULT_TTL_MS >= now;
      })
      .map((command) =>
        (command.status === "pending" || command.status === "claimed") && command.expiresAt <= now
          ? {
              ...command,
              status: "expired" as const,
              result: {
                ok: false,
                action: command.input.action,
                error: "The Chrome browser bridge did not answer in time.",
              },
            }
          : command,
      );
    return { ...relay, commands, cancelledEnqueueIds: relay.cancelledEnqueueIds?.filter((entry) => entry.expiresAt > now) };
  }

  private async writeChromeRelay(relay: ChromeRelayState): Promise<void> {
    await this.ctx.storage.put("chrome-relay", relay);
  }

  private async executeChrome(
    command: Extract<BrowserCommand, { kind: `chrome-${string}` }>,
  ): Promise<Response> {
    const runId = "runId" in command ? command.runId : "";
    const relay = await this.readChromeRelay(runId);
    if (
      (command.kind === "chrome-poll" || command.kind === "chrome-result") &&
      relay.actor &&
      (relay.actor !== command.actor || relay.runId !== command.runId)
    ) {
      throw new BrowserCommandError("Chrome browser session not found.");
    }
    switch (command.kind) {
      case "chrome-enqueue": {
        if (command.input.action === "stop") {
          const now = Date.now();
          await this.writeChromeRelay({
            ...relay,
            actor: command.actor,
            runId: command.runId,
            stoppedAt: now,
            commands: relay.commands.map((item) =>
              item.status === "pending" || item.status === "claimed"
                ? {
                    ...item,
                    status: "cancelled",
                    result: {
                      ok: false,
                      action: item.input.action,
                      error: "Stopped by the person.",
                    },
                  }
                : item,
            ),
          });
          return json({ ok: true, action: "stop", stopped: true });
        }
        if (relay.stoppedAt)
          return json(
            {
              ok: false,
              action: command.input.action,
              error: "The person stopped this Chrome browser session.",
            },
            409,
          );
        const id = command.commandId ?? crypto.randomUUID().replaceAll("-", "");
        if (!/^[a-f0-9]{32}$/.test(id)) throw new BrowserCommandError("Invalid Chrome browser command id.");
        if (command.enqueueDeadlineAt !== undefined &&
          (!Number.isFinite(command.enqueueDeadlineAt) || command.enqueueDeadlineAt <= Date.now()))
          throw new BrowserCommandError("The Chrome browser enqueue deadline expired.");
        if (relay.cancelledEnqueueIds?.some((entry) => entry.id === id))
          throw new BrowserCommandError("The Chrome browser action was already cancelled.");
        // An accidental retry of a known id must not enqueue the same action a second time.
        const existing = relay.commands.find((item) => item.id === id);
        if (existing) {
          if (relay.actor !== command.actor || JSON.stringify(existing.input) !== JSON.stringify(command.input))
            throw new BrowserCommandError("Chrome browser command id already used for another action.");
          return json({ commandId: id, state: "queued" });
        }
        if (
          relay.commands.filter((item) => item.status === "pending" || item.status === "claimed")
            .length >= 8
        ) {
          throw new BrowserCommandError("Too many Chrome browser actions are waiting.");
        }
        const now = Date.now();
        const item: ChromeCommandState = {
          id,
          input: command.input,
          createdAt: now,
          expiresAt: now + CHROME_COMMAND_TTL_MS,
          status: "pending",
        };
        await this.writeChromeRelay({
          ...relay,
          actor: command.actor,
          runId: command.runId,
          commands: [...relay.commands, item],
        });
        return json({ commandId: id, state: "queued" });
      }
      case "chrome-status": {
        const item = relay.commands.find((entry) => entry.id === command.commandId);
        if (!item) throw new BrowserCommandError("Chrome browser command not found.");
        return json({
          status: item.status,
          ...(item.result ? { result: item.result } : {}),
          ...(relay.stoppedAt ? { stopped: true } : {}),
        });
      }
      case "chrome-cancel": {
        // If enqueue has not reached us, retain the cancellation so a delayed request cannot queue it.
        const missing = !relay.commands.some((item) => item.id === command.commandId);
        const cancelledEnqueueIds = relay.cancelledEnqueueIds ?? [];
        await this.writeChromeRelay({
          ...relay,
          cancelledEnqueueIds: missing && /^[a-f0-9]{32}$/.test(command.commandId) &&
            !cancelledEnqueueIds.some((entry) => entry.id === command.commandId)
            ? [...cancelledEnqueueIds, { id: command.commandId, expiresAt: Date.now() + CHROME_COMMAND_TTL_MS }]
            : cancelledEnqueueIds,
          // One action only: the session stays open. A finished action keeps its result.
          commands: relay.commands.map((item) =>
            item.id === command.commandId && (item.status === "pending" || item.status === "claimed")
              ? {
                  ...item,
                  status: "cancelled",
                  result: { ok: false, action: item.input.action, error: "Stopped by the person." },
                }
              : item,
          ),
        });
        return json({ ok: true });
      }
      case "chrome-start": {
        if (relay.usedReconnectNonces?.includes(command.reconnectNonce))
          throw new BrowserCommandError("Chrome browser reconnect nonce was already used.");
        await this.writeChromeRelay({
          ...relay,
          actor: command.actor,
          runId: command.runId,
          stoppedAt: undefined,
          usedReconnectNonces: [...(relay.usedReconnectNonces ?? []), command.reconnectNonce].slice(
            -32,
          ),
        });
        return json({ ok: true, state: "active" });
      }
      case "chrome-poll": {
        const now = Date.now();
        const available = relay.commands.filter((item) => item.status === "pending").slice(0, 8);
        if (available.length) {
          const ids = new Set(available.map((item) => item.id));
          await this.writeChromeRelay({
            ...relay,
            commands: relay.commands.map((item) =>
              ids.has(item.id) ? { ...item, status: "claimed", claimedAt: now } : item,
            ),
          });
        }
        return json({
          state: relay.stoppedAt
            ? "stopped"
            : available.length || relay.commands.some((item) => item.status === "claimed")
              ? "active"
              : "idle",
          ...(relay.stoppedAt ? { stoppedAt: relay.stoppedAt } : {}),
          commands: available.map((item) => ({
            version: 1,
            id: item.id,
            createdAt: item.createdAt,
            expiresAt: item.expiresAt,
            session: relay.runId,
            input: item.input,
          })),
        });
      }
      case "chrome-result": {
        const item = relay.commands.find((entry) => entry.id === command.commandId);
        if (!item || (item.status !== "pending" && item.status !== "claimed"))
          throw new BrowserCommandError("Chrome browser command is no longer pending.");
        if (command.result.action !== item.input.action)
          throw new BrowserCommandError("Chrome browser result does not match the queued action.");
        await this.writeChromeRelay({
          ...relay,
          commands: relay.commands.map((entry) =>
            entry.id === item.id ? { ...entry, status: "done", result: command.result } : entry,
          ),
        });
        return json({ accepted: true });
      }
      case "chrome-stop": {
        const now = Date.now();
        await this.writeChromeRelay({
          ...relay,
          actor: command.actor,
          runId: command.runId,
          stoppedAt: now,
          commands: relay.commands.map((item) =>
            item.status === "pending" || item.status === "claimed"
              ? {
                  ...item,
                  status: "cancelled",
                  result: { ok: false, action: item.input.action, error: "Stopped by the person." },
                }
              : item,
          ),
        });
        return json({ state: "stopped", stoppedAt: now });
      }
    }
  }

  private async canUseLogin({ actor, scope }: Pick<SignInApproval, "actor" | "scope">) {
    if (scope.kind === "personal") return scope.id === actor;
    const membership =
      this.env.AGENT_AUDIT &&
      (await getTeamWorkspaceMembership({ AGENT_AUDIT: this.env.AGENT_AUDIT }, scope.id, actor));
    return membership?.role === "owner" || membership?.role === "admin";
  }

  private async activeSecrets(used: NonNullable<Session["signedIn"]>) {
    const credentials =
      this.env.AGENT_AUDIT &&
      (await this.canUseLogin(used)) &&
      (await decryptBrowserLogin(
        { ...this.env, AGENT_AUDIT: this.env.AGENT_AUDIT },
        used.scope,
        used.login,
      ));
    if (!credentials)
      throw new BrowserCommandError(
        "Saved login is no longer available. Open a new browser to continue.",
      );
    const code = credentials.totpSecret
      ? await browserLoginCode(credentials.totpSecret, used.usedAt)
      : null;
    return [credentials.password, credentials.totpSecret, code];
  }

  private async execute(command: BrowserCommand, owner?: string): Promise<Response> {
    if (command.kind.startsWith("secret-"))
      return this.executeSecret(command as Extract<BrowserCommand, { kind: `secret-${string}` }>);
    if (command.kind.startsWith("chrome-"))
      return this.executeChrome(command as Extract<BrowserCommand, { kind: `chrome-${string}` }>);
    let session = await this.ctx.storage.get<Session>("session");
    if (session && session.expiresAt <= Date.now()) {
      await this.close(session);
      session = undefined;
    }
    const human = command.kind === "control" || command.kind === "frame";
    if (session?.controller && !human && command.kind !== "end")
      throw new BrowserCommandError(PAUSED);
    if (session?.owner && session.owner !== owner && !human) throw new BrowserCommandError(IN_USE);
    if (command.kind === "open") return this.open(command, owner, session);
    if (!session) {
      if (command.kind === "frame")
        return json({ state: (await this.ctx.storage.get("closed")) ? "closed" : "none" });
      if (command.kind === "end" || command.kind === "close") return json({ closed: true });
      if (command.kind === "control" && command.control.action === "stop")
        return json({ state: "closed" });
      throw new BrowserCommandError("Open a browser session with browser_open first.");
    }
    if (
      command.kind === "close" ||
      command.kind === "end" ||
      (command.kind === "control" && command.control.action === "stop")
    ) {
      await this.close(session);
      return json({ closed: true, state: "closed" });
    }
    if (command.kind === "control") {
      if (session.controller && session.controller !== command.actor)
        throw new BrowserCommandError(PAUSED);
      if (command.control.action === "takeover" || command.control.action === "handback") {
        const controller = command.control.action === "takeover" ? command.actor : undefined;
        if (controller !== session.controller) {
          session = { ...session, controller, approval: undefined };
          const expiresAt = this.deadline(session);
          await this.save(session, expiresAt);
          session = { ...session, expiresAt };
          await this.receipt(
            command.actor,
            command.runId,
            controller ? "browser_takeover" : "browser_handback",
          );
          // The site often answers a sign-in after the last input, so save the cookies again here.
          if (!controller && session.profile)
            await this.browserPage(session, command).catch(() => undefined);
        }
        return json(this.state(session, command.actor));
      }
      if (command.control.action === "record-start") {
        if (session.controller !== command.actor)
          throw new BrowserCommandError("Take over the browser before recording a demonstration.");
        if (session.recording)
          return json({
            ...this.state(session, command.actor),
            recording: true,
            startedAt: session.recording.startedAt,
          });
        session.recording = {
          startedAt: Date.now(),
          actor: command.actor,
          origin: session.origin ?? session.signedIn?.login.origin ?? "the demonstrated site",
          steps: [],
        };
        await this.save(session);
        await this.receipt(command.actor, command.runId, "browser_teach_start");
        return json({ ...this.state(session, command.actor), recording: true });
      }
      if (command.control.action === "record-stop") {
        const result = await this.finishRecording(session, command.actor);
        await this.save(session);
        await this.receipt(command.actor, command.runId, "browser_teach_stop");
        return json({ ...this.state(session, command.actor), ...result });
      }
      if (session.controller !== command.actor)
        throw new BrowserCommandError("Take over the browser before sending input.");
    }
    if (command.kind !== "frame") {
      const expiresAt = this.deadline(session);
      await this.save(session, expiresAt);
      session = { ...session, expiresAt };
    }
    return this.browserPage(session, command);
  }
}
