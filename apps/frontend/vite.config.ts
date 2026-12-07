import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import autoprefixer from "autoprefixer";
import tailwindcss from "tailwindcss";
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
};
const browserScript = (source: string) =>
  stripTypeScriptTypes(readFileSync(resolve(rootDir, "browser", source), "utf8"));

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
  css: { postcss: { plugins: [tailwindcss(), autoprefixer()] } },
  build: {
    emptyOutDir: true,
    target: "es2022",
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) {
            if (id.includes("/components/DiffView") || id.includes("/components/founder-"))
              return "founder-diff";
            if (
              id.includes("/components/HarnessSessionPanel") ||
              id.includes("/components/RemoteAccessView")
            )
              return "remote-runtime";
            return undefined;
          }
          if (id.includes("xterm")) return "xterm";
          if (id.includes("@git-diff-view") || id.includes("diff-match-patch"))
            return "diff-viewer";
          return undefined;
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
