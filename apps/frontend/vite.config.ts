import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { dashboardPreload, isDashboardRoot } from "./dashboard-preload.ts";

const rootDir = fileURLToPath(new URL(".", import.meta.url));

// PWA shell files live in public/app/; the push service worker and the
// pre-paint theme bootstrap are TypeScript in browser/ and ship with types
// stripped. All of them must land in the client bundle, while the single
// publicDir (../web/public) cannot cover frontend-owned files.
const PWA_SHELL_FILES = [
  "manifest.webmanifest",
  "apple-touch-icon.png",
  "icon-192.png",
  "icon-512.png",
  "icon-maskable-512.png",
  "favicon.svg",
  "favicon-32x32.png",
  "favicon.ico",
];
const PWA_MIME: Record<string, string> = {
  "manifest.webmanifest": "application/manifest+json",
  "apple-touch-icon.png": "image/png",
  "icon-192.png": "image/png",
  "icon-512.png": "image/png",
  "icon-maskable-512.png": "image/png",
  "favicon.svg": "image/svg+xml",
  "favicon-32x32.png": "image/png",
  "favicon.ico": "image/x-icon",
};
const BROWSER_SCRIPTS: Record<string, string> = {
  "app/push-sw.js": "push-sw.ts",
  "assets/theme-bootstrap.js": "theme-bootstrap.ts",
  "assets/session-bootstrap.js": "session-bootstrap.ts",
};
const browserScript = (source: string) =>
  stripTypeScriptTypes(readFileSync(resolve(rootDir, "browser", source), "utf8"));

type ModuleLookup = (id: string) => { isEntry: boolean; importers: readonly string[] } | null;
// The dashboard is loaded by src/dashboard-start.tsx, so its static imports are
// a second start group: the sign-in screen does not need them.
// The router loads each page component as its own module right after the entry.
const isPageComponent = (id: string) => id.includes("?tsr-split=component");
const isSharedPackage = (id: string) => id.includes("/packages/shared/") || id.includes("/node_modules/zod/")
  || id.includes("/node_modules/@hugeicons/core-free-icons/") || id.includes("/src/icon-sets/");

const reachability = { start: new Map<string, boolean>(), dashboard: new Map<string, boolean>() };

// True when the module is statically imported (directly or transitively) by a
// root of the group. Those modules ship with the group whatever happens, so
// they go into one chunk instead of being scattered over dozens of tiny shared
// chunks that each cost a request.
function reachable(id: string, getModuleInfo: ModuleLookup, group: keyof typeof reachability): boolean {
  const cache = reachability[group];
  const known = cache.get(id);
  if (known !== undefined) return known;
  const seen = new Set<string>([id]);
  const queue = [id];
  while (queue.length) {
    const current = queue.pop() as string;
    const info = getModuleInfo(current);
    if (!info) continue;
    if (group === "start" ? info.isEntry || isPageComponent(current) : isDashboardRoot(current)) {
      cache.set(id, true);
      return true;
    }
    for (const importer of info.importers) {
      if (cache.get(importer) === true) {
        cache.set(id, true);
        return true;
      }
      if (!seen.has(importer)) {
        seen.add(importer);
        queue.push(importer);
      }
    }
  }
  for (const visited of seen) cache.set(visited, false);
  return false;
}

// The entry and the Start client import Shiba's router, and a group takes the
// imports of its files. In a library group they would pull in Shiba's own code.
const importsOwnCode = (id: string) => /[\\/]@tanstack[\\/](?:react-start|react-start-client|start-client-core)[\\/]/.test(id);

// Vite's import() helper: every start file with a lazy import needs it.
const isBundlerHelper = (id: string) => id.endsWith("vite/preload-helper.js");

/** Names the chunk for a file that a start group needs, or null to leave it to the bundler. */
function startGroup(group: keyof typeof reachability, name: string, files: "library" | "own" = "library") {
  return (id: string, context: { getModuleInfo: ModuleLookup }) => {
    // Everything imports the @shiba/shared index, so its import graph says
    // nothing; the bundler places these files by real use.
    if (isSharedPackage(id)) return null;
    const isLibrary = isBundlerHelper(id) || (id.includes("node_modules") && !importsOwnCode(id));
    if (isLibrary !== (files === "library")) return null;
    return reachable(id, (moduleId) => context.getModuleInfo(moduleId), group) ? name : null;
  };
}

export default defineConfig({
  root: rootDir,
  resolve: {
    alias: {
      // lucide imports resolve to the Hugeicons-backed shim; keeps call sites
      // untouched while swapping the glyph set (src/icons.tsx).
      "lucide-react": resolve(rootDir, "src/icons.tsx"),
      "@shiba/sdk": resolve(rootDir, "../../packages/sdk/src/index.ts"),
    },
  },
  // The dashboard's favicon and og:image live only in apps/web/public.
  publicDir: resolve(rootDir, "../web/public"),
  build: {
    emptyOutDir: true,
    target: "es2022",
    sourcemap: false,
  },
  environments: {
    client: {
      build: {
        rollupOptions: {
          output: {
            entryFileNames: "assets/build/[name]-[hash].js",
            chunkFileNames: "assets/build/[name]-[hash].js",
            codeSplitting: {
              // Highest priority first: a file that two groups match, and its
              // imports, go to the earlier one. Library chunks are separate
              // because a release that changes only Shiba keeps them cached.
              groups: [
                { name: "xterm", priority: 6, test: /[\\/]@xterm[\\/].*\.(?:m?js|cjs)$/ },
                { name: "diff-viewer", priority: 5, test: /@git-diff-view|diff-match-patch/ },
                { name: startGroup("start", "start-lib"), debugName: "start-lib", priority: 4 },
                { name: startGroup("dashboard", "app-lib"), debugName: "app-lib", priority: 3 },
                { name: startGroup("start", "start", "own"), debugName: "start", priority: 2 },
                { name: startGroup("dashboard", "app", "own"), debugName: "app", priority: 1 },
                // Without a group, the parts that several views share become dozens of tiny files.
                { name: "ui-lib", test: /node_modules[\\/]@ui-sdk[\\/]/, minShareCount: 4 },
                { name: "ui", test: /[\\/]src[\\/]components[\\/]ui[\\/]/, minShareCount: 4 },
                { name: "editor-lib", test: /node_modules[\\/](?:@tiptap|prosemirror-|linkifyjs|mdast-util-|micromark)/ },
              ],
            },
          },
        },
      },
    },
  },
  server: {
    port: 5173,
    // Same-origin in prod; in dev the Worker runs on 8788 (8787 is often taken).
    proxy: {
      "/api": { target: "http://localhost:8788", ws: true },
      "/agents": { target: "http://localhost:8788", ws: true },
    },
    open: "/",
  },
  plugins: [
    tanstackStart({
      // The Worker serves /app/ from public/app/index.html; the default shell is /_shell.html.
      spa: { enabled: true, maskPath: "/app", prerender: { outputPath: "/app/index" } },
    }),
    tailwindcss(),
    viteReact(),
    dashboardPreload(),
    {
      name: "pwa-shell",
      applyToEnvironment: (env) => env.name === "client",
      generateBundle() {
        for (const [fileName, source] of Object.entries(BROWSER_SCRIPTS)) {
          this.emitFile({ type: "asset", fileName, source: browserScript(source) });
        }
        for (const name of PWA_SHELL_FILES) {
          this.emitFile({
            type: "asset",
            fileName: `app/${name}`,
            source: readFileSync(resolve(rootDir, "public", "app", name)),
          });
        }
      },
      // generateBundle never runs in dev, and publicDir is apps/web/public,
      // so /app/* 404s locally without this. Matched against the known list so
      // the dev URL is never used to build a path.
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const source = BROWSER_SCRIPTS[(req.url ?? "/").split("?")[0]?.slice(1) ?? ""];
          if (!source) {
            next();
            return;
          }
          res.writeHead(200, { "content-type": "text/javascript" });
          res.end(browserScript(source));
        });
        server.middlewares.use("/app", (req, res, next) => {
          const name = (req.url ?? "/").split("?")[0];
          const file = PWA_SHELL_FILES.find((f) => `/${f}` === name);
          if (!file) {
            next();
            return;
          }
          res.writeHead(200, {
            "content-type": PWA_MIME[file] ?? "application/octet-stream",
          });
          res.end(readFileSync(resolve(rootDir, "public", "app", file)));
        });
      },
    },
  ],
});
