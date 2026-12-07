import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const extensionsRoot = fileURLToPath(new URL("../extensions/", import.meta.url));

/** Chrome loads plain JavaScript from the extension folder; strip types from each sibling .ts next to its manifest. */
export function buildExtensions(root = extensionsRoot): string[] {
  const built: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === "node_modules") continue;
    const directory = join(root, entry.name);
    for (const name of readdirSync(directory)) {
      if (!name.endsWith(".ts") || name.endsWith(".d.ts")) continue;
      const output = join(directory, `${name.slice(0, -3)}.js`);
      writeFileSync(output, stripTypeScriptTypes(readFileSync(join(directory, name), "utf8")));
      built.push(output);
    }
  }
  return built;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) buildExtensions();
