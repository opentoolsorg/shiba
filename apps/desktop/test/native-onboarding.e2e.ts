/**
 * The native shell drives the real first-run flow against a real Worker: pick an
 * employee, skip the model step, pick a starter task, then prove that the chosen
 * employee and its renamed thread survive a process restart.
 *
 * The flow is the four-step one in `apps/frontend/src/components/FirstRunFlow.tsx`
 * (employee, model, task, result). Steps 1 and 2 take over the chat area; steps 3
 * and 4 render inside the employee's own thread.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { type ElectronApplication, _electron as electron, type Page } from "playwright-core";
import { expect, test } from "vitest";
import { startWorkerFixture } from "../../backend/test/acceptance/worker-fixture.ts";

interface Progress {
  draftTaskId: string | null;
  draftTask: {
    version: number;
    goal: string;
    employeeId: string | null;
    employeeVersion: number | null;
    completedSteps: string[];
    skippedSteps: string[];
  } | null;
  currentStep: string;
  activatedAt: number | null;
  dismissedAt: number | null;
}

async function api<T>(page: Page, url: string): Promise<T> {
  return page.evaluate(async (target) => {
    const response = await fetch(target);
    if (!response.ok) throw new Error(`${target} HTTP ${response.status}`);
    return response.json();
  }, url);
}

const progress = (page: Page) => api<Progress>(page, "/api/onboarding/progress");

// The Worker fixture builds and boots a real Worker before the app starts, so this
// journey needs more than the config's default per-test budget.
const TEST_TIMEOUT_MS = 300_000;

test("the native first-run flow keeps the employee and its thread across a restart", async () => {
  const fixture = await startWorkerFixture({ localRuntime: true });
  const userData = await mkdtemp(path.join(tmpdir(), "shiba-native-first-run-"));
  let app: ElectronApplication | undefined;
  const nativeLogs: string[] = [];

  const launch = async (overrides: Record<string, string> = {}) => {
    const native = await electron.launch({
      chromiumSandbox: true,
      args: ["test/electron-bootstrap.cts"],
      env: {
        ...Object.fromEntries(
          ["DISPLAY", "XAUTHORITY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR"].flatMap((key) =>
            process.env[key] ? [[key, process.env[key]]] : [],
          ),
        ),
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        HOME: userData,
        TMPDIR: tmpdir(),
        SHELL: "",
        SHIBA_DESKTOP_URL: fixture.origin,
        SHIBA_DESKTOP_TEST_USER_DATA: userData,
        SHIBA_LOCAL_RUN_ROOT: path.join(userData, "daemon"),
        ...overrides,
      },
    });
    native.process().stderr?.on("data", (chunk: Buffer) => {
      nativeLogs.push(chunk.toString().slice(-4096));
      if (nativeLogs.length > 20) nativeLogs.shift();
    });
    native.process().on("exit", (code, signal) => nativeLogs.push(`Electron exit ${code}/${signal}`));
    return native;
  };

  const threadName = "Native fixture retained thread";

  /** A relaunch lands on the dashboard thread it left, without the setup takeover. */
  const reopenDashboard = async (): Promise<{ page: Page; relaunchedApp: ElectronApplication }> => {
    const relaunchedApp = await launch();
    app = relaunchedApp;
    const page = await relaunchedApp.firstWindow();
    page.setDefaultTimeout(20_000);
    await page.waitForURL(
      (url) => url.origin === fixture.origin && ["/app/", "/work/", "/threads/"].includes(url.pathname),
    );
    await expect(
      page.getByRole("region", { name: /^What should your first AI employee help with\?$/ }).isVisible(),
    ).resolves.toBe(false);
    return { page, relaunchedApp };
  };

  try {
    // First launch: the launcher asks hosted or self-hosted before it opens a
    // dashboard, and refuses a plain-http server address.
    app = await launch({ SHIBA_DESKTOP_SETUP: "1", SHIBA_DESKTOP_URL: "" });
    let page = await app.firstWindow();
    page.setDefaultTimeout(20_000);
    await page.waitForURL(/setup\.html/);
    await expect(page.locator("#hosted").isChecked()).resolves.toBe(true);
    await page.locator("#self-hosted").check();
    await page.locator("input#url").fill("http://insecure.example");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.getByRole("alert").textContent()).resolves.toContain("https://");
    await page.locator("input#url").fill(fixture.origin);
    const opened = app.waitForEvent("window");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    page = await opened;
    await page.waitForURL(
      (url) => url.origin === fixture.origin && ["/app/", "/work/", "/threads/"].includes(url.pathname),
    );
    await page.getByRole("button", { name: "Create account", exact: true }).click();
    await page.getByLabel("Name", { exact: true }).fill("Native Fixture Owner");
    await page.getByLabel("Email", { exact: true }).fill("native-owner@example.test");
    await page.getByLabel("Password", { exact: true }).fill("native-fixture-only-password-2026!");
    await page.getByRole("button", { name: "Create account", exact: true }).click();
    await page.getByRole("navigation", { name: "Workspace areas", exact: true }).waitFor();

    // Organization workspaces are intentionally selected first for a new account. This
    // journey covers the personal first-run flow, so make that scope choice explicitly.
    await page.getByRole("button", { name: "native-owner@example.test · workspace" }).click();
    await page.getByRole("menuitemradio", { name: "native-owner's workspace" }).waitFor();
    await page.getByRole("menuitemradio", { name: "Personal workspace" }).click();

    await page.goto(`${fixture.origin}/threads/`);

    // Step 1: pick a role. The heading announces the position through the step line.
    const employeeStep = page.getByRole("region", { name: "What should your first AI employee help with?" });
    await employeeStep.waitFor();
    await expect(employeeStep.getByText("Step 1 of 4").isVisible()).resolves.toBe(true);
    // The radio itself is sr-only; clicking its card label selects it like a person would.
    await employeeStep.getByText("Research", { exact: true }).click();
    await expect(employeeStep.getByRole("radio", { name: /^Research/ }).isChecked()).resolves.toBe(true);
    await employeeStep.getByRole("button", { name: "Create employee", exact: true }).click();

    // Step 2: the fixture connects no provider, so the model step is skipped rather
    // than blocking the journey.
    const modelStep = page.getByRole("region", { name: /needs a model to think with$/ });
    await modelStep.waitFor();
    await expect(modelStep.getByText("Step 2 of 4").isVisible()).resolves.toBe(true);
    await modelStep.getByRole("button", { name: "Do this later", exact: true }).click();

    // Step 3: leaving setup opens the employee's own thread, which offers the
    // starter tasks for the chosen role.
    const taskGuide = page.getByRole("region", { name: /^Give .+ a first task$/ });
    await taskGuide.waitFor({ timeout: 30_000 });
    const starters = taskGuide.getByRole("list", { name: "Starter tasks" });
    const goal = (await starters.getByRole("button").first().textContent())?.trim() ?? "";
    expect(goal.length).toBeGreaterThan(0);
    await starters.getByRole("button", { name: goal, exact: true }).click();
    // Picking a starter fills the composer; nothing is sent until the person sends it.
    await expect.poll(() => page.locator("#chat-message-composer textarea").inputValue()).toBe(goal);
    // This fixture connects no provider, and with no usable model the draft stays
    // editable while the send control refuses: that gate is the invariant here.
    const composer = page.locator("#chat-message-composer");
    await expect(composer.locator('button[type="submit"]').isDisabled()).resolves.toBe(true);

    const chosen = await progress(page);
    expect(chosen.draftTask?.completedSteps).toContain("employee");
    expect(chosen.draftTask?.employeeId).not.toBeNull();
    // Nothing was sent, so the flow has not recorded a goal or activated the account.
    expect(chosen.draftTask?.goal ?? "").toBe("");
    expect(chosen.activatedAt).toBeNull();

    // Name the thread so the restart can prove it survives.
    await page.getByRole("button", { name: "Rename thread", exact: true }).first().click();
    await page.getByLabel("Thread name", { exact: true }).fill(threadName);
    await page.getByRole("button", { name: "Save name", exact: true }).click();
    await page.getByRole("form", { name: "Rename thread", exact: true }).waitFor({ state: "detached" });
    await app.close();
    app = undefined;

    // Relaunch: the shell reopens the dashboard rather than the setup takeover,
    // and the employee and the renamed thread are both still there.
    const reopened = await reopenDashboard();
    page = reopened.page;
    await page.goto(`${fixture.origin}/threads/`);
    const resumed = await progress(page);
    expect(resumed.draftTask?.employeeId).toBe(chosen.draftTask?.employeeId);
    expect(resumed.activatedAt).toBeNull();

    const threads = await api<{ sessions: Array<{ id: string; name: string }> }>(page, "/api/sessions");
    expect(threads.sessions.some((thread) => thread.name === threadName)).toBe(true);

    const employees = await api<{ agents: Array<{ id: string; config: { name: string } }> }>(
      page,
      "/api/custom-agents",
    );
    expect(employees.agents.some((employee) => employee.id === resumed.draftTask?.employeeId)).toBe(true);

    const registrations = await reopened.relaunchedApp.evaluate(
      () => (globalThis as { __protocolRegistrations?: number }).__protocolRegistrations,
    );
    expect(registrations).toBe(0);
  } finally {
    if (app) await app.close().catch(() => {});
    await fixture.stop();
    await rm(userData, { recursive: true, force: true });
  }
}, TEST_TIMEOUT_MS);
