/** Select the existing repository mode before exercising coding controls. */
export async function selectRepositoryTask(page) {
  const work = page.getByRole("tablist", { name: "Conversation mode", exact: true })
    .getByRole("tab", { name: "Work", exact: true });
  await work.waitFor({ state: "visible" });
  if (await work.getAttribute("aria-selected") !== "true") await work.click();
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
    const area = { Agents: "Team", Chats: "Chat", Work: "Work" }[view];
    await rail.getByRole("button", { name: area, exact: true }).click();
    return;
  }
  if (!["Integrations", "Approvals", "Pull requests"].includes(view)) {
    throw new Error(`Unsupported fixture destination: ${view}`);
  }
  // Route retirement moved Approvals into the Home area; Integrations remains
  // under Settings and Pull requests under Work (see APP_AREAS in app-navigation.ts).
  const area = { Integrations: "Settings", Approvals: "Home", "Pull requests": "Work" }[view];
  await rail.getByRole("button", { name: area, exact: true }).click();
  // Settings renders its own directory instead of the shared area
  // destinations (SettingsPage: showAreaNavigation={false}).
  const destinations = area === "Settings" ? "Settings directory" : `${area} destinations`;
  await page.getByRole("navigation", { name: destinations, exact: true }).filter({ visible: true }).first()
    .getByRole("button", { name: view, exact: true }).click();
}

export async function openEmployeeThread(page, employeeName, threadName) {
  const panel = page.getByRole("complementary", { name: "Employees", exact: true });
  const expand = panel.getByRole("button", { name: `Expand ${employeeName} threads`, exact: true });
  const collapse = panel.getByRole("button", { name: `Collapse ${employeeName} threads`, exact: true });
  await expand.or(collapse).waitFor({ state: "visible" });
  if (await expand.isVisible()) await expand.click();
  await panel.getByRole("group", { name: `${employeeName} threads`, exact: true })
    .getByRole("button").filter({ has: page.getByText(threadName, { exact: true }) }).first().click();
}
