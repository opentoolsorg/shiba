import { readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const source = new URL("../browser/app.ts", import.meta.url);
const target = new URL("../public/app.js", import.meta.url);

writeFileSync(target, stripTypeScriptTypes(readFileSync(source, "utf8")));
