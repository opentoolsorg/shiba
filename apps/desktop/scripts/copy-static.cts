const fs: typeof import("node:fs") = require("node:fs");

for (const name of ["setup.html", "local-browser.html", "local-browser.css", "capture.html", "capture.css"]) {
  fs.copyFileSync(`src/${name}`, `dist/${name}`);
}

const modulePrelude =
  /^"use strict";\nObject\.defineProperty\(exports, "__esModule", \{ value: true \}\);\n/;
for (const name of ["local-browser-ui.js", "setup.js", "capture-ui.js"]) {
  const file = `dist/${name}`;
  const source = fs.readFileSync(file, "utf8");
  if (!modulePrelude.test(source))
    throw new Error(`${name} did not have the expected CommonJS prelude`);
  fs.writeFileSync(file, source.replace(modulePrelude, ""));
}
fs.cpSync("src/fonts", "dist/fonts", { recursive: true });
