/** Select the existing repository mode before exercising coding controls. */
export async function selectRepositoryTask(page) {
  const startThread = page.getByRole("button", { name: /^Start a thread with / });
  if (await startThread.isVisible()) await startThread.click();
  const work = page.getByRole("radiogroup", { name: "Conversation mode", exact: true })
    .getByRole("radio", { name: "Work", exact: true });
  await work.waitFor({ state: "visible" });
  if (await work.getAttribute("aria-checked") !== "true") await work.click();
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
  if (["Agents", "Roster", "Chats", "Work"].includes(view)) {
    const area = { Agents: "Employees", Roster: "Employees", Chats: "Chats", Work: "Work" }[view];
    await rail.getByRole("button", { name: area, exact: true }).click();
    if (view === "Agents" || view === "Roster") {
      // The Employees rail opens the default employee conversation; the roster
      // is the explicit destination in the contextual panel.
      await page.getByRole("button", { name: "All employees", exact: true }).filter({ visible: true }).first().click();
    }
    return;
  }
  if (!["Integrations", "Approvals", "Pull requests"].includes(view)) {
    throw new Error(`Unsupported fixture destination: ${view}`);
  }
  // Navigation groups moved Integrations under Extensions and approvals under Work.
  const area = { Integrations: "Extensions", Approvals: "Work", "Pull requests": "Work" }[view];
  if (view === "Integrations") {
    await page.goto(new URL("/integrations/", page.url()).href);
    await page.getByRole("button", { name: "Browse capability catalog", exact: true }).waitFor({ state: "visible" });
    return;
  }
  if (view === "Pull requests") {
    await page.goto(new URL("/diff/", page.url()).href);
    await page.getByRole("combobox", { name: "Select run for diff inspection", exact: true }).waitFor({ state: "visible" });
    return;
  }
  if (["Files", "Extensions", "Automations"].includes(area)) {
    await rail.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: area, exact: true }).click();
  } else {
    await rail.getByRole("button", { name: area, exact: true }).click();
  }
  const destinations = page.getByRole("navigation", { name: `${area} destinations`, exact: true }).filter({ visible: true }).first();
  await destinations.waitFor({ state: "visible" });
  const target = destinations.getByRole("button", { name: view, exact: true });
  if (!await target.isVisible()) {
    await destinations.getByRole("button", { name: `${area} directory`, exact: true }).click();
  }
  await target.click();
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
  const expand = panel.getByRole("button", { name: `Expand ${employeeName} threads`, exact: true });
  const show = panel.getByRole("button", { name: `Show ${employeeName} threads`, exact: true });
  const collapse = panel.getByRole("button", { name: `Collapse ${employeeName} threads`, exact: true });
  await expand.or(show).or(collapse).waitFor({ state: "visible" });
  if (await expand.isVisible()) await expand.click();
  else if (await show.isVisible() && await show.getAttribute("aria-expanded") !== "true") await show.click();
  const group = panel.getByRole("group", { name: `${employeeName} threads`, exact: true });
  await group.waitFor({ state: "visible" });
  const exact = group.getByRole("button").filter({ has: page.getByText(threadName, { exact: true }) });
  // Fixture employees own one thread; use it when the refreshed title differs.
  if (await exact.count()) await exact.first().click();
  else await group.getByRole("button").first().click();
}
