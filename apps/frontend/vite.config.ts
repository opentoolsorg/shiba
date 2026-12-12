import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";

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
const entryReachability = new Map<string, boolean>();

// True when the module is statically imported (directly or transitively) by an
// entry. Those modules ship on the cold path whatever happens, so they are
// grouped into one app chunk and one vendor chunk instead of being scattered
// over dozens of tiny shared chunks that each cost a request.
function entryReachable(id: string, getModuleInfo: ModuleLookup): boolean {
  const known = entryReachability.get(id);
  if (known !== undefined) return known;
  const seen = new Set<string>([id]);
  const queue = [id];
  while (queue.length) {
    const current = queue.pop() as string;
    const info = getModuleInfo(current);
    if (!info) continue;
    if (info.isEntry) {
      entryReachability.set(id, true);
      return true;
    }
    for (const importer of info.importers) {
      if (entryReachability.get(importer) === true) {
        entryReachability.set(id, true);
        return true;
      }
      if (!seen.has(importer)) {
        seen.add(importer);
        queue.push(importer);
      }
    }
  }
  for (const visited of seen) entryReachability.set(visited, false);
  return false;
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
            manualChunks(id, { getModuleInfo }) {
              if (!id.includes("node_modules")) return entryReachable(id, getModuleInfo) ? "app" : undefined;
              if (/\.(?:m?js|cjs)$/.test(id) && id.includes("/@xterm/")) return "xterm";
              if (id.includes("@git-diff-view") || id.includes("diff-match-patch"))
                return "diff-viewer";
              return entryReachable(id, getModuleInfo) ? "vendor" : undefined;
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
