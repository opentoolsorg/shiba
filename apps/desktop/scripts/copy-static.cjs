const fs = require("node:fs");

for (const name of ["setup.html", "setup.js", "local-browser.html", "local-browser.css"]) {
  fs.copyFileSync(`src/${name}`, `dist/${name}`);
}

const ui = "dist/local-browser-ui.js";
const source = fs.readFileSync(ui, "utf8");
const modulePrelude = /^"use strict";\nObject\.defineProperty\(exports, "__esModule", \{ value: true \}\);\n/;
if (!modulePrelude.test(source)) throw new Error("local-browser-ui.js did not have the expected CommonJS prelude");
fs.writeFileSync(ui, source.replace(modulePrelude, ""));
fs.cpSync("src/fonts", "dist/fonts", { recursive: true });
