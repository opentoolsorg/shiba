import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import autoprefixer from "autoprefixer";
import tailwindcss from "tailwindcss";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";
const rootDir = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
export default defineConfig({
  root: resolve(rootDir, ".harness"),
  plugins: [viteReact()],
  resolve: { alias: { "lucide-react": resolve(rootDir, "src/icons.tsx"), "@shiba/sdk": resolve(rootDir, "../../packages/sdk/src/index.ts") } },
  css: { postcss: { plugins: [tailwindcss({ config: resolve(rootDir, "tailwind.config.ts") }), autoprefixer()] } },
  publicDir: resolve(rootDir, "../web/public"),
  server: { fs: { allow: [resolve(rootDir, "../..")] } },
});
