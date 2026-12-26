import { readFileSync } from "node:fs";
import { validateEmployeeBundle } from "@shiba/shared";
import { describe, expect, it } from "vitest";

describe("Shopify launch reviewer public recipe", () => {
  it("passes the canonical personal import contract without any granted authority", () => {
    const recipe = validateEmployeeBundle(JSON.parse(readFileSync(
      new URL("../../web/public/employee-packs/shopify-launch-reviewer.json", import.meta.url), "utf8",
    )));
    expect(recipe.audience).toBe("personal");
    expect(recipe.toolGrants).toEqual([]);
    expect(recipe.requirements).toEqual([]);
    expect(recipe.routines.every((routine) => routine.enabled === false)).toBe(true);
    expect(recipe.profile.expectedDeliverables).toEqual(["launch-review.md", "launch-findings.csv"]);
  });
});
