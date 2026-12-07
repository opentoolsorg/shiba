import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sources = ["bin/shiba", "lib/cli", "lib/installer", "lib/tar"];

for (const name of sources) {
  const source = readFileSync(join(root, "src", `${name}.ts`), "utf8");
  const code = stripTypeScriptTypes(source).replace(/(\bfrom\s+|\bimport\s*\()(["'])(\.{1,2}\/[^"']+)\.ts\2/g, "$1$2$3.js$2");
  const target = join(root, `${name}.js`);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, code);
  if (name.startsWith("bin/")) chmodSync(target, 0o755);
}
