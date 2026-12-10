/**
 * The three things a person can start from anywhere on the desktop. Each one
 * runs only from a native user action — a global shortcut, the tray, or the
 * app menu — or, for a screenshot, from a click in Shiba's own window. Nothing
 * a page, a deep link, the daemon, or an agent sends can reach these.
 */

export type UserAction = "quick-panel" | "dictate" | "screenshot";

/** Electron accelerators; a taken one stays unregistered and the tray and menu entries still work. */
export const GLOBAL_SHORTCUTS: Readonly<Record<UserAction, string>> = {
  "quick-panel": "CommandOrControl+Shift+Space",
  dictate: "Alt+Shift+D",
  screenshot: "Alt+Shift+S",
};

export const USER_ACTION_LABELS: Readonly<Record<UserAction, string>> = {
  "quick-panel": "Quick Panel",
  dictate: "Dictate",
  screenshot: "Take Screenshot…",
};

export const USER_ACTIONS = Object.keys(GLOBAL_SHORTCUTS) as readonly UserAction[];

export interface ShortcutRegistry {
  register(accelerator: string, callback: () => void): boolean;
}

/** Registers every shortcut and returns the ones the OS refused. */
export function registerGlobalShortcuts(
  registry: ShortcutRegistry,
  run: (action: UserAction) => void,
): UserAction[] {
  const refused: UserAction[] = [];
  for (const action of USER_ACTIONS) {
    let registered = false;
    try {
      registered = registry.register(GLOBAL_SHORTCUTS[action], () => run(action));
    } catch {
      registered = false;
    }
    if (!registered) refused.push(action);
  }
  return refused;
}

export function isUserAction(value: string): value is UserAction {
  return (USER_ACTIONS as readonly string[]).includes(value);
}
