import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("./app.tsx", import.meta.url), "utf8").split("\n");
const WINDOW = 7;

describe("employee link and workspace pickers", () => {
  it("tells the employee link before every person-initiated workspace switch", () => {
    const unpaired = source.flatMap((line, index) => {
      if (!line.includes("teamDirectory.selectWorkspace(")) return [];
      const before = source.slice(Math.max(0, index - WINDOW), index + 1).join("\n");
      return before.includes("employeeRoute.clearForWorkspaceSelection(") ? [] : [`app.tsx:${index + 1}`];
    });
    expect(unpaired).toEqual([]);
  });

  it("drops the task brief through the shared lifetime rule", () => {
    const text = source.join("\n");
    expect(text).toContain("if (!taskConversationStillShown(mainView, employeeLinkTarget.kind)) setTaskConversation(null);");
  });
});
