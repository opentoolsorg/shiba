import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { expect, it } from "vitest";

const srcDir = resolve(import.meta.dirname);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

it("gives every box with a border a radius", () => {
  const square: string[] = [];
  for (const file of sourceFiles(srcDir)) {
    const source = readFileSync(file, "utf8");
    // Class text with a border on all sides, from its first quote. Text that starts with a shared style takes the radius from it.
    for (const match of source.matchAll(/(?<=[\s={([:,?])(["`])((?:(?!\1)[^\n])*?(?<![\w:-])border(?=[\s"`])(?:(?!\1)[^\n])*)\1/g)) {
      const classes = match[2]!;
      if (/rounded|shiba-|^\$\{|(?<![\w-])border-0(?![\w-])/.test(classes) || !/border-[([]|bg-|(?<![\w-])p[xy]?-/.test(classes)) continue;
      square.push(`${relative(srcDir, file)}:${source.slice(0, match.index).split("\n").length}`);
    }
  }
  expect(square).toEqual([]);
});
