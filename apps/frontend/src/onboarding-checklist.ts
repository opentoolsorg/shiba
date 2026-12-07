export const CHECKLIST_ITEMS = [
  { id: "first-task", label: "Prepare your first task" },
  { id: "invite", label: "Invite a teammate" },
  { id: "provider", label: "Connect a provider" },
  { id: "employee", label: "Set up an employee" },
  { id: "slack", label: "Connect Slack" },
  { id: "automations", label: "Create an automation" },
  { id: "desktop", label: "Get the desktop app" },
] as const;
export type ChecklistItemId = typeof CHECKLIST_ITEMS[number]["id"];
export type ChecklistState = { enabled: boolean; dismissed: boolean; tooltipSeen: boolean; done: ChecklistItemId[] };

const key = (scope: string) => `shiba:onboarding-checklist:${scope}`;
const EMPTY: ChecklistState = { enabled: false, dismissed: false, tooltipSeen: false, done: [] };

export function parseChecklistState(raw: string | null): ChecklistState {
  try {
    const value = JSON.parse(raw ?? "null") as Partial<ChecklistState> | null;
    if (!value || typeof value !== "object") return EMPTY;
    const ids = new Set<string>(CHECKLIST_ITEMS.map((item) => item.id));
    return {
      enabled: value.enabled === true,
      dismissed: value.dismissed === true,
      tooltipSeen: value.tooltipSeen === true,
      done: Array.isArray(value.done) ? [...new Set(value.done.filter((id): id is ChecklistItemId => typeof id === "string" && ids.has(id)))] : [],
    };
  } catch { return EMPTY; }
}

export function readChecklist(scope: string): ChecklistState {
  try { return parseChecklistState(window.localStorage.getItem(key(scope))); } catch { return EMPTY; }
}

export function writeChecklist(scope: string, state: ChecklistState) {
  try { window.localStorage.setItem(key(scope), JSON.stringify(state)); } catch { /* private mode */ }
  window.dispatchEvent(new Event("shiba:onboarding-checklist"));
}

/** Called when first-run setup finishes or is skipped: shows the checklist, with the first task done once it exists. */
export function enableChecklist(scope: string, firstTaskStarted: boolean) {
  const current = readChecklist(scope);
  if (current.enabled && (!firstTaskStarted || current.done.includes("first-task"))) return;
  writeChecklist(scope, { ...current, enabled: true,
    done: firstTaskStarted ? [...new Set<ChecklistItemId>([...current.done, "first-task"])] : current.done });
}

<<<<<<< HEAD
/** Team workspaces lead with inviting people; solo accounts start with the first task. */
export function orderChecklistItems(teamFirst: boolean): readonly typeof CHECKLIST_ITEMS[number][] {
  if (!teamFirst) return CHECKLIST_ITEMS;
  const invite = CHECKLIST_ITEMS.find((item) => item.id === "invite")!;
  return [invite, ...CHECKLIST_ITEMS.filter((item) => item.id !== "invite")];
}

/** Real events complete items too: an item is done the moment its backing state exists. */
||||||| parent of e12079ee (feat(onboarding): order invite-a-teammate first for team workspaces and complete it only on a created invitation)
/** Clicking is not the only way an item completes: real workspace state counts too. */
=======
/** Team workspaces lead with inviting people; solo accounts start with the first task. */
export function orderChecklistItems(teamFirst: boolean): readonly typeof CHECKLIST_ITEMS[number][] {
  if (!teamFirst) return CHECKLIST_ITEMS;
  const invite = CHECKLIST_ITEMS.find((item) => item.id === "invite")!;
  return [invite, ...CHECKLIST_ITEMS.filter((item) => item.id !== "invite")];
}

/** Real events complete items too: an item is done the moment its backing state exists. */
export function markChecklistDone(scope: string, id: ChecklistItemId) {
  const current = readChecklist(scope);
  if (current.done.includes(id)) return;
  writeChecklist(scope, { ...current, done: [...current.done, id] });
}

/** Clicking is not the only way an item completes: real workspace state counts too. */
>>>>>>> e12079ee (feat(onboarding): order invite-a-teammate first for team workspaces and complete it only on a created invitation)
export function markChecklistDone(scope: string, id: ChecklistItemId) {
  const current = readChecklist(scope);
  // Completing a real setup step surfaces the remaining steps; a dismissed checklist stays hidden.
  const enabled = current.dismissed ? current.enabled : true;
  if (current.done.includes(id) && enabled === current.enabled) return;
  writeChecklist(scope, { ...current, enabled, done: [...new Set<ChecklistItemId>([...current.done, id])] });
}

export function checklistVisible(state: ChecklistState, derivedDone: readonly ChecklistItemId[], items: readonly typeof CHECKLIST_ITEMS[number][] = CHECKLIST_ITEMS): boolean {
  const done = new Set([...state.done, ...derivedDone]);
  return state.enabled && !state.dismissed && items.some((item) => !done.has(item.id));
}
