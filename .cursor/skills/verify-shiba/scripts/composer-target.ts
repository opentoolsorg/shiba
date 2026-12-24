/** Select the existing repository mode before exercising coding controls. */
export async function selectRepositoryTask(page) {
  // Chat is the default composer; a draft becomes a reviewable task through "Turn into task".
  // An employee's own thread uses the runtime composer; every other thread uses the chat composer.
  // A thread reopened in its remembered task mode shows the task composer directly, so wait for
  // whichever settles before deciding.
  const taskComposer = page.getByTestId("task-composer");
  const draft = page.getByRole("form", { name: "Chat composer" }).locator("textarea")
    .or(page.getByLabel("Runtime message", { exact: true }));
  const startThread = page.getByRole("button", { name: /^Start a thread with / });
  await taskComposer.or(draft).or(startThread).first().waitFor({ state: "visible" });
  if (await startThread.isVisible()) await startThread.click();
  await taskComposer.or(draft).first().waitFor({ state: "visible" });
  // A reopened thread can change from the chat composer to its remembered task composer during these
  // steps, so a step that finds no draft looks again.
  const deadline = Date.now() + 30_000, timeout = 2_000;
  while (!(await taskComposer.isVisible())) {
    try {
      if (!(await draft.first().inputValue({ timeout })).trim()) await draft.first().fill("Prepare a repository task", { timeout });
      await page.getByRole("button", { name: "Turn into task", exact: true }).filter({ visible: true }).first().click({ timeout });
      await taskComposer.waitFor({ state: "visible", timeout });
    } catch (error) {
      if (Date.now() > deadline) throw error;
    }
  }
  const skip = page.getByRole("button", { name: "Skip for now", exact: true });
  if (await skip.isVisible()) await skip.click();
  const composer = page.getByTestId("task-composer");
  await composer.waitFor({ state: "visible" });
  const target = composer.getByRole("combobox", { name: "Work target", exact: true });
  await target.selectOption("repository");
  const repository = page.getByRole("form", { name: "Task composer", exact: true });
  await repository.waitFor({ state: "visible" });
  await repository.getByRole("textbox", { name: "Task description", exact: true }).waitFor({ state: "visible" });
  return repository;
}

const setupNudgeHandled = new WeakSet();

/** Follow the desktop menu used by the shared dashboard. */
export async function openAppView(page, view) {
  const inspectorClose = page.getByRole("button", { name: "Close task", exact: true });
  if (await inspectorClose.isVisible()) await inspectorClose.click();
  if (!setupNudgeHandled.has(page)) {
    setupNudgeHandled.add(page);
    await page.addLocatorHandler(page.getByRole("dialog", { name: "Your first task is waiting", exact: true }),
      (dialog) => dialog.getByRole("button", { name: "Not now", exact: true }).click());
  }
  const rail = page.getByRole("navigation", { name: "Workspace areas", exact: true }).filter({ visible: true }).first();
  // While something waits, the name of Agents ends with ", N waiting".
  const agents = rail.getByRole("button", { name: /^Agents(?: ?, \d+ waiting)?$/ });
  if (view === "Chats") {
    // Agents opens the newest chat with Shiba. The shortcut keeps the chat that is selected.
    await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
    await page.keyboard.press("Alt+Digit2");
    return;
  }
  if (view === "Work") {
    await rail.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: "All tasks", exact: true }).click();
    return;
  }
  if (view === "Integrations") {
    await rail.getByRole("button", { name: "Apps", exact: true }).click();
    return;
  }
  if (!["Agents", "Roster", "Approvals"].includes(view)) throw new Error(`Unsupported fixture destination: ${view}`);
  await agents.click();
  if (view === "Agents") return;
  const list = page.getByRole("complementary", { name: "Agents", exact: true });
  if (view === "Roster") {
    // All agents, under the list, opens the roster and its create form.
    await list.getByRole("button", { name: "All agents", exact: true }).click();
    await page.getByRole("heading", { level: 1, name: "Agents", exact: true }).waitFor();
    return;
  }
  // Needs you opens Approvals. The row has a number while something waits.
  await list.getByRole("button", { name: /^Needs you ?\d*$/ }).click();
}

/** Pull requests left navigation but stays routable: open the Work diff surface by URL, keeping the session. */
export async function openPullRequests(page) {
  const url = new URL(page.url());
  url.pathname = "/work/";
  url.searchParams.set("tab", "diff");
  await page.goto(url.toString());
}

export async function openEmployeeThread(page, employeeName, threadName) {
  const panel = page.getByRole("complementary", { name: "Agents", exact: true });
  // The default employee's card toggles with "Expand/Collapse <name> threads"; other employees'
  // rows open the employee on click and expand only through the "Show <name> threads" chevron.
  const toggle = panel.getByRole("button", { name: `Expand ${employeeName} threads`, exact: true })
    .or(panel.getByRole("button", { name: `Collapse ${employeeName} threads`, exact: true }))
    .or(panel.getByRole("button", { name: `Show ${employeeName} threads`, exact: true }));
  await toggle.waitFor({ state: "visible" });
  if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
  await panel.getByRole("group", { name: `${employeeName} threads`, exact: true })
    .getByRole("button").filter({ has: page.getByText(threadName, { exact: true }) }).first().click();
}

/** Open an employee's page: from the list beside the roster, or from the Archived list. A row starts with the name. */
export async function openEmployeePage(page, employeeName) {
  const name = employeeName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const row = { name: new RegExp(`^${name}`) };
  await page.getByRole("complementary", { name: "Agents", exact: true }).getByRole("button", row)
    .or(page.getByRole("link", row)).first().click();
  await page.getByRole("heading", { level: 1, name: employeeName, exact: true }).waitFor();
}
