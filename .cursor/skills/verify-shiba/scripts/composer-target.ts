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
  if (!(await taskComposer.isVisible())) {
    if (!(await draft.first().inputValue()).trim()) await draft.first().fill("Prepare a repository task");
    await page.getByRole("button", { name: "Turn into task", exact: true }).filter({ visible: true }).first().click();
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

/** Follow the desktop rail and contextual panels used by the shared dashboard. */
export async function openAppView(page, view) {
  const inspectorClose = page.getByRole("button", { name: "Close task", exact: true });
  if (await inspectorClose.isVisible()) await inspectorClose.click();
  if (!setupNudgeHandled.has(page)) {
    setupNudgeHandled.add(page);
    await page.addLocatorHandler(page.getByRole("dialog", { name: "Your first task is waiting", exact: true }),
      (dialog) => dialog.getByRole("button", { name: "Not now", exact: true }).click());
  }
  const rail = page.getByRole("navigation", { name: "Workspace areas", exact: true }).filter({ visible: true }).first();
  if (["Agents", "Chats", "Work"].includes(view)) {
    const area = { Agents: "Employees", Chats: "Chats", Work: "Work" }[view];
    await rail.getByRole("button", { name: area, exact: true }).click();
    return;
  }
  if (view === "Roster") {
    // The Employees rail opens the default employee's chat, or the roster while the account still
    // loads. The Employees link in the area directory opens the roster (and its create form) from both.
    await rail.getByRole("button", { name: "Employees", exact: true }).click();
    await openDestination(page, "Employees", "Employees");
    await page.getByRole("heading", { level: 1, name: "Employees", exact: true }).waitFor();
    return;
  }
  if (view === "Integrations") {
    // Integrations is the Extensions area's default view; Extensions lives in the rail's More menu.
    await rail.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: "Extensions", exact: true }).click();
    return;
  }
  if (view !== "Approvals") throw new Error(`Unsupported fixture destination: ${view}`);
  // Approvals sits under Work, in the area directory (open unless the user closed it).
  // Both buttons append ", N pending approvals" to their names while approvals wait.
  await rail.getByRole("button", { name: /^Work(?: ?, \d+ pending approvals)?$/ }).click();
  await openDestination(page, "Work", /^Approvals(?: ?, \d+ pending approvals)?$/);
}

/** Click a link in an area's directory, which is open unless the user closed it. */
async function openDestination(page, area, name) {
  const destinations = page.getByRole("navigation", { name: `${area} destinations`, exact: true }).filter({ visible: true }).first();
  const directory = destinations.getByRole("button", { name: `${area} directory`, exact: true });
  if (await directory.getAttribute("aria-expanded") !== "true") await directory.click();
  await destinations.getByRole("button", { name, exact: true }).click();
}

/** Pull requests left navigation but stays routable: open the Work diff surface by URL, keeping the session. */
export async function openPullRequests(page) {
  const url = new URL(page.url());
  url.pathname = "/work/";
  url.searchParams.set("tab", "diff");
  await page.goto(url.toString());
}

export async function openEmployeeThread(page, employeeName, threadName) {
  const panel = page.getByRole("complementary", { name: "Employees", exact: true });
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
