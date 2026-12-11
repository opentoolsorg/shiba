/**
 * The shell's Electron entries are bundled, so they may reach `@shiba/shared`
 * values only through the dependency-free leaves. A value import of the package
 * barrel would pull zod and effect into the main-process bundle, and an import
 * of anything with its own bare imports would leave the bundle needing a
 * workspace package that publishes TypeScript source — which the packaged app
 * cannot load at runtime (PRI-131).
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const desktop = path.resolve(import.meta.dirname, "..");
const shared = path.resolve(desktop, "../../packages/shared");
const sharedExports = (
  JSON.parse(readFileSync(path.join(shared, "package.json"), "utf8")) as {
    exports: Record<string, string>;
  }
).exports;

/** `import { a, type B } from "x"` — a value binding is any specifier not marked `type`. */
const importPattern = /import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+"([^"]+)"/g;

function sharedImports(source: string): { specifiers: string; from: string }[] {
  return [...source.matchAll(importPattern)]
    .map((match) => ({ specifiers: match[1] ?? "", from: match[2] ?? "" }))
    .filter((entry) => entry.from.startsWith("@shiba/shared"));
}

function hasValueBinding(specifiers: string, statementIsTypeOnly: boolean): boolean {
  if (statementIsTypeOnly) return false;
  return specifiers
    .split(",")
    .map((entry) => entry.trim())
    .some((entry) => entry.length > 0 && !entry.startsWith("type "));
}

function fileImportsOf(file: string): string[] {
  return [...readFileSync(file, "utf8").matchAll(importPattern)].map((match) => match[2] ?? "");
}

describe("shell imports of @shiba/shared", () => {
  const sources = readdirSync(path.join(desktop, "src"))
    .filter((name) => name.endsWith(".ts"))
    .map((name) => ({ name, source: readFileSync(path.join(desktop, "src", name), "utf8") }));

  it("reaches values only through declared subpaths, never the barrel", () => {
    for (const { name, source } of sources) {
      for (const match of source.matchAll(importPattern)) {
        const statementIsTypeOnly = match[0].trimStart().startsWith("import type");
        if (!hasValueBinding(match[1] ?? "", statementIsTypeOnly)) continue;
        const from = match[2] ?? "";
        expect(from, `${name} imports the @shiba/shared barrel at runtime`).not.toBe("@shiba/shared");
      }
    }
  });

  it("bundles only leaves that themselves import nothing", () => {
    const values = sources.flatMap(({ name, source }) =>
      sharedImports(source)
        .filter((entry) => hasValueBinding(entry.specifiers, false))
        .map((entry) => ({ name, from: entry.from })),
    );
    // The shell does take values from shared today; keep this honest rather
    // than passing vacuously if a future refactor removes them.
    expect(values.length).toBeGreaterThan(0);
    for (const { name, from } of values) {
      const subpath = `.${from.slice("@shiba/shared".length)}`;
      const target = sharedExports[subpath];
      if (target === undefined) {
        throw new Error(`${name} imports ${from}, which the package does not declare`);
      }
      expect(fileImportsOf(path.resolve(shared, target)), `${from} is not a leaf module`).toEqual([]);
    }
  });
});
