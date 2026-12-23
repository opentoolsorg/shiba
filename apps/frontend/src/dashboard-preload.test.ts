import type { Rolldown } from "vite";
import { describe, expect, it } from "vitest";
import { dashboardFiles, withPreloads } from "../dashboard-preload";

const chunk = (fileName: string, imports: string[], moduleIds: string[] = []) => ({ type: "chunk", fileName, imports, moduleIds });
const bundle = (...files: Array<{ fileName: string }>) =>
  Object.fromEntries(files.map((file) => [file.fileName, file])) as unknown as Rolldown.OutputBundle;

describe("dashboard preload", () => {
  it("finds the dashboard chunk and every file that it imports, once", () => {
    const files = dashboardFiles(bundle(
      { type: "asset", fileName: "assets/styles.css" } as { fileName: string },
      chunk("index.js", ["react.js"], ["/repo/apps/frontend/src/router.tsx"]),
      chunk("app.js", ["react.js", "app-lib.js", "index.js"], ["/repo/apps/frontend/src/app-navigation.ts", "/repo/apps/frontend/src/app.tsx"]),
      chunk("app-lib.js", ["react.js"]),
      chunk("react.js", []),
      chunk("SettingsView.js", ["app.js"]),
    ));
    expect(files).toEqual(["app.js", "react.js", "app-lib.js", "index.js"]);
  });

  it("stops the build when no file holds the dashboard", () => {
    expect(() => dashboardFiles(bundle(chunk("index.js", [])))).toThrow("src/app.tsx");
  });

  it("adds only the files that the page does not name yet, after the start files", () => {
    const html = '<head><link rel="modulepreload" href="/react.js"/><script src="/assets/session-bootstrap.js"></script></head><body></body>';
    expect(withPreloads(html, ["app.js", "react.js"])).toBe(
      '<head><link rel="modulepreload" href="/react.js"/><script src="/assets/session-bootstrap.js"></script><link rel="modulepreload" href="/app.js" fetchPriority="low"/></head><body></body>',
    );
  });
});
