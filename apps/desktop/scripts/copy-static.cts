const fs: typeof import("node:fs") = require("node:fs");

for (const name of ["setup.html", "local-browser.html", "local-browser.css", "capture.html", "capture.css"]) {
  fs.copyFileSync(`src/${name}`, `dist/${name}`);
}

// The bundled pages are classic <script> files in a sandboxed page: they
// get no module loader and no require(). A CommonJS or ESM emit would break
// them at load with a ReferenceError instead of failing the build.
for (const name of ["local-browser-ui.js", "setup.js", "capture-ui.js"]) {
  const source = fs.readFileSync(`dist/${name}`, "utf8");
  if (/(?:^|[^.\w])(?:require|exports|module)\s*[(.]/.test(source))
    throw new Error(`${name} is a module, not a plain page script`);
}
fs.cpSync("src/fonts", "dist/fonts", { recursive: true });
