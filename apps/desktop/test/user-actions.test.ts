import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseDeepLink } from "../src/deep-link.js";
import { GLOBAL_SHORTCUTS, isUserAction, registerGlobalShortcuts, USER_ACTIONS } from "../src/user-actions.js";

const src = path.resolve(import.meta.dirname, "../src");
const read = (name: string) => readFileSync(path.join(src, name), "utf8");

describe("global shortcuts", () => {
  it("registers one accelerator per action and runs that action", () => {
    const registered = new Map<string, () => void>();
    const ran: string[] = [];
    const refused = registerGlobalShortcuts(
      {
        register: (accelerator, callback) => {
          registered.set(accelerator, callback);
          return true;
        },
      },
      (action) => ran.push(action),
    );
    expect(refused).toEqual([]);
    expect([...registered.keys()]).toEqual(USER_ACTIONS.map((action) => GLOBAL_SHORTCUTS[action]));
    for (const callback of registered.values()) callback();
    expect(ran).toEqual(["quick-panel", "dictate", "screenshot"]);
  });

  it("reports an accelerator another app holds, or one the OS rejects, without stopping the rest", () => {
    const refused = registerGlobalShortcuts(
      {
        register: (accelerator) => {
          if (accelerator === GLOBAL_SHORTCUTS.dictate) return false;
          if (accelerator === GLOBAL_SHORTCUTS.screenshot) throw new Error("bad accelerator");
          return true;
        },
      },
      () => {},
    );
    expect(refused).toEqual(["dictate", "screenshot"]);
  });

  it("recognizes only its own tray ids", () => {
    expect(isUserAction("screenshot")).toBe(true);
    expect(isUserAction("open")).toBe(false);
  });
});

describe("only a person starts capture or dictation", () => {
  const userActionModules = ["user-actions", "quick-panel", "capture-overlay", "panel-intents"];
  const importsAny = (source: string) =>
    userActionModules.some((name) => source.includes(`"./${name}.js"`));

  it("only main, the tray, and the panel window import the user-action surface", () => {
    const importers = readdirSync(src)
      .filter((name) => name.endsWith(".ts"))
      .filter((name) => importsAny(read(name)))
      .sort();
    expect(importers).toEqual(["main.ts", "quick-panel.ts", "tray.ts"]);
  });

  it("main reaches the actions only from a shortcut, the tray, the app menu, or a click in its own windows", () => {
    const main = read("main.ts");
    const calls = [...main.matchAll(/runUserAction\b/g)].length;
    expect(main).toContain("registerGlobalShortcuts(globalShortcut, runUserAction)");
    expect(main).toContain("click: () => runUserAction(action)");
    expect(main).toMatch(/if \(isUserAction\(id\)\) \{\n {4}runUserAction\(id\);/);
    // Declaration plus the three entry points above.
    expect(calls).toBe(4);
    expect([...main.matchAll(/captureOverlay\.capture\(\)|captureOverlay\?\.capture\(\)/g)].length).toBe(1);
    expect([...main.matchAll(/captureOverlay\??\.capture\(/g)].length).toBe(2);
    expect(main).toContain("return await captureOverlay.capture(requester);");
    expect([...main.matchAll(/kind: "dictate"/g)].length).toBe(1);
  });

  it("a deep link cannot name a capture or dictation", () => {
    for (const raw of ["shiba://capture", "shiba://screenshot", "shiba://dictate", "shiba://open/quick-panel"]) {
      expect(parseDeepLink(raw)).toBeNull();
    }
  });

  it("the preload exposes capture only behind a user activation check", () => {
    const preload = read("preload.ts");
    expect(preload).toMatch(/if \(!navigator\.userActivation\?\.isActive\) \{\n {4}return Promise\.resolve\(\{ ok: false, code: "needs_user_action" \}\);/);
    expect([...preload.matchAll(/ipcRenderer\.invoke\("desktop:capture-screen"\)/g)].length).toBe(1);
    expect(preload).not.toContain("dictat");
  });
});
