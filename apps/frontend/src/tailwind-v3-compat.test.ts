import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const srcDir = resolve(import.meta.dirname);
const styles = readFileSync(join(srcDir, "styles.css"), "utf8");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

function cssClass(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, (char) => `\\${char}`);
}

describe("Tailwind 3 space and divide selectors", () => {
  it("restores the v3 selector for every space-* and divide-* class the dashboard uses", () => {
    const used = new Set<string>();
    for (const file of sourceFiles(srcDir)) {
      for (const match of readFileSync(file, "utf8").matchAll(/(?<![\w-])((?:[a-z0-9-]+:)*-?(?:space-[xy]-[^\s"'`]+|divide-[^\s"'`]+))/g)) {
        used.add(match[1]!);
      }
    }
    expect(used.size).toBeGreaterThan(0);
    const missing = [...used].filter((name) => !styles.includes(`.${cssClass(name)} > :not([hidden]) ~ :not([hidden])`));
    expect(missing).toEqual([]);
  });
});
