import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Plugin, Rolldown } from "vite";

export const isDashboardRoot = (id: string) => id.endsWith("/apps/frontend/src/app.tsx");

/** The dashboard chunk and every chunk it imports statically. */
export function dashboardFiles(bundle: Rolldown.OutputBundle): string[] {
  const root = Object.values(bundle).find((file) => file.type === "chunk" && file.moduleIds.some(isDashboardRoot));
  if (!root) throw new Error("No client chunk holds src/app.tsx, so the page cannot preload the dashboard.");
  const files = new Set([root.fileName]);
  for (const fileName of files) {
    const file = bundle[fileName];
    if (file?.type === "chunk") for (const imported of file.imports) files.add(imported);
  }
  return [...files];
}

/** Adds a preload for each file that the page does not name yet, after the files of the sign-in screen. */
export function withPreloads(html: string, files: string[]): string {
  const links = files
    .filter((file) => !html.includes(`href="/${file}"`))
    .map((file) => `<link rel="modulepreload" href="/${file}" fetchPriority="low"/>`);
  return html.replace("</head>", `${links.join("")}</head>`);
}

/**
 * The start code imports the dashboard with import(), so a browser would find
 * its files only after the start code has run: one more network round trip for
 * each signed-in person. The page names them instead. The low priority and the
 * place after the start files keep the sign-in form first.
 */
export function dashboardPreload(): Plugin {
  let files: string[] = [];
  return {
    name: "dashboard-preload",
    // TanStack Start writes the page in a "post" hook of a "post" plugin. The same
    // two settings and a later place in the plugin list run this one after it.
    enforce: "post",
    generateBundle(_options, bundle) {
      if (this.environment.name === "client") files = dashboardFiles(bundle);
    },
    buildApp: {
      order: "post",
      async handler(builder) {
        const { root, build } = builder.environments.client!.config;
        const page = join(root, build.outDir, "app/index.html");
        await writeFile(page, withPreloads(await readFile(page, "utf8"), files));
      },
    },
  };
}
