#!/usr/bin/env node
/** Merge the hand-maintained legacy v1 spec with zod-generated mobile/OpenAI additions. */
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(new URL("..", import.meta.url).pathname);
const specPath = resolve(root, "apps/backend/src/v1/openapi.json");
const sourcePath = resolve(root, "apps/backend/src/v1/openapi-mobile.ts");
const check = process.argv.includes("--check");

const require = createRequire(import.meta.url);
const { createJiti } = require("jiti");
const jiti = createJiti(import.meta.url, { interopDefault: true });
const { v1MobileOpenApiAddition } = await jiti.import(sourcePath);

const baseText = readFileSync(specPath, "utf8");
const base = JSON.parse(baseText);
base.paths = { ...(base.paths ?? {}), ...v1MobileOpenApiAddition.paths };
base.components = base.components ?? {};
base.components.schemas = { ...(base.components.schemas ?? {}), ...v1MobileOpenApiAddition.schemas };
base.components.securitySchemes = {
  ...(base.components.securitySchemes ?? {}),
  cookieAuth: { type: "apiKey", in: "cookie", name: "better-auth.session_token", description: "Dashboard same-origin session; org API keys remain the machine-client contract." },
};
const generated = `${JSON.stringify(base, null, 2)}\n`;
if (check) {
  if (generated !== baseText) {
    console.error("apps/backend/src/v1/openapi.json is stale; run pnpm openapi:generate");
    process.exit(1);
  }
  console.log("openapi.json is up to date");
} else {
  writeFileSync(specPath, generated);
  console.log(`wrote ${specPath}`);
}
