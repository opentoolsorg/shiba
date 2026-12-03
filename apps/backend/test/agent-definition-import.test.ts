import { describe, expect, it } from "vitest";
import { translateAgentDefinition } from "../src/agent-definition-import.js";

const file = (path: string, content: string) => ({ path, content });

describe("agent definition importers", () => {
  it("translates Claude Code instructions and permissions without inheriting autonomous mode", () => {
    const result = translateAgentDefinition({
      sourceFormat: "claude-code",
      files: [
        file("CLAUDE.md", "# Repo rules\nWrite small reviewed changes."),
        file(".claude/settings.json", JSON.stringify({
          model: "claude-sonnet-4-6",
          permissions: {
            allow: ["WebFetch", "mcp__docs__search"],
            deny: ["Bash(rm -rf *)"],
            defaultMode: "bypassPermissions",
            additionalDirectories: ["/tmp/private"],
            futureSetting: { enabled: true },
          },
          hooks: { PreToolUse: [{ command: "echo nope" }] },
          env: { TOKEN: "not-imported" },
        })),
      ],
    });
    expect(result.recipe.profile).toMatchObject({ name: "Imported Claude Code employee", roleTemplateId: "engineering", harness: "claude-code", codingModel: "anthropic/claude-sonnet-4-6" });
    expect(result.recipe.profile.instructions).toContain("Write small reviewed changes.");
    expect(result.recipe.profile.instructions).toContain("Bash(rm -rf *)");
    expect(result.toolGrants).toHaveLength(2);
    expect(result.toolGrants.every((grant) => grant.approval === "needs-approval")).toBe(true);
    expect(result.warnings.join(" ")).toContain("bypassPermissions");
    expect(result.unsupported.join(" ")).toContain("hooks");
    expect(result.notes.join(" ")).toContain("futureSetting");
    expect(JSON.stringify(result)).not.toContain("not-imported");
  });

  it("parses Claude subagent frontmatter name and tools", () => {
    const result = translateAgentDefinition({
      sourceFormat: "claude-code",
      files: [file(".claude/agents/reviewer.md", "---\nname: Reviewer\nmodel: sonnet\ntools: Read, browser_open\ncustom: 3\n---\nReview diffs carefully.")],
    });
    expect(result.recipe.profile.name).toBe("Reviewer");
    expect(result.recipe.profile.codingModel).toBe("anthropic/sonnet");
    expect(result.toolGrants.map((grant) => grant.source)).toEqual(["Read", "browser_open"]);
    expect(result.toolGrants[1]).toMatchObject({ approval: "needs-approval", capabilityId: "mcp:shiba:browser_open" });
    expect(result.notes.join(" ")).toContain("custom");
  });

  it("translates Codex AGENTS.md and TOML tools conservatively", () => {
    const result = translateAgentDefinition({
      sourceFormat: "codex",
      files: [
        file("AGENTS.md", "Follow the repository validation gate."),
        file(".codex/config.toml", `model = "gpt-5.3-codex"\napproval_policy = "never"\nsandbox_mode = "danger-full-access"\n\n[tools]\nweb_search = true\nshell = false\n\n[tools.browser]\nenabled = true\n\n[mcp_servers.docs]\nurl = "https://docs.example.com/mcp"\n\n[mcp_servers.local]\ncommand = "npx secret-server"\n`),
      ],
    });
    expect(result.recipe.profile).toMatchObject({ harness: "codex", codingModel: "openai/gpt-5.3-codex" });
    expect(result.toolGrants.every((grant) => grant.approval === "needs-approval")).toBe(true);
    expect(result.toolGrants.map((grant) => grant.source)).toEqual(["web_search", "browser.enabled"]);
    expect(result.recipe.requirements).toEqual([expect.objectContaining({ kind: "mcp", name: "docs" })]);
    expect(result.warnings.join(" ")).toContain("approval_policy never");
    expect(result.unsupported.join(" ")).toContain("danger-full-access");
    expect(result.unsupported.join(" ")).toContain("stdio/command");
    expect(JSON.stringify(result)).not.toContain("npx secret-server");
  });

  it("combines Cursor rule files and preserves unknown frontmatter as notes", () => {
    const result = translateAgentDefinition({
      sourceFormat: "cursor",
      files: [
        file(".cursorrules", "Always inspect neighboring code."),
        file(".cursor/rules/review.mdc", "---\ndescription: Careful reviewer\nglobs: src/**\nalwaysApply: false\nfutureFlag: true\n---\nReport verified defects first."),
      ],
    });
    expect(result.recipe.profile).toMatchObject({ name: "Careful reviewer", harness: "cursor", roleTemplateId: "engineering" });
    expect(result.recipe.profile.instructions).toContain("Always inspect neighboring code.");
    expect(result.recipe.profile.instructions).toContain("Report verified defects first.");
    expect(result.notes.join(" ")).toContain("futureFlag");
    expect(result.notes.join(" ")).toContain("alwaysApply=false");
  });

  it("selects an OpenClaw agent, imports markdown instructions, and gates every tool", () => {
    const result = translateAgentDefinition({
      sourceFormat: "openclaw",
      agentId: "main",
      files: [
        file("openclaw.yaml", `agents:\n  entries:\n    main:\n      name: Workspace aide\n      identity:\n        name: Aidy\n        emoji: "🐶"\n      model:\n        primary: anthropic/claude-sonnet-4-6\n      skills: [research]\n      tools:\n        profile: coding\n        allow: [browser, exec, knowledge_search]\n        deny: [browser.act]\n        elevated:\n          enabled: true\n      runtime:\n        type: node\n      futureField: enabled\n`),
        file("AGENTS.md", "Use concise evidence-backed answers."),
        file("SOUL.md", "Be warm and careful."),
        file("MEMORY.md", "A private source memory that must not become instructions."),
        file("skills/research/SKILL.md", "---\nname: Research\n---\nUse only cited evidence."),
      ],
    });
    expect(result.recipe.profile).toMatchObject({ name: "Aidy", emoji: "🐶", roleTemplateId: "engineering", codingModel: "anthropic/claude-sonnet-4-6" });
    expect(result.recipe.profile.instructions).toContain("Use concise evidence-backed answers.");
    expect(result.recipe.profile.instructions).toContain("browser.act");
    expect(result.toolGrants.every((grant) => grant.approval === "needs-approval")).toBe(true);
    expect(result.toolGrants.find((grant) => grant.source === "browser")).toMatchObject({ capabilityId: "mcp:shiba:browser_open" });
    expect(result.recipe.skills[0]).toMatchObject({ name: "Research", instructions: "Use only cited evidence." });
    expect(result.recipe.requirements).toEqual([]);
    expect(result.unsupported.join(" ")).toContain("MEMORY.md");
    expect(result.warnings.join(" ")).toContain("elevated");
    expect(result.notes.join(" ")).toContain("futureField");
    expect(result.recipe.profile.instructions).not.toContain("private source memory");
  });

  it("reports malformed input honestly and requires importable instructions", () => {
    expect(() => translateAgentDefinition({ sourceFormat: "codex", files: [file("config.toml", "model = [broken")] })).toThrow(/malformed TOML/);
    expect(() => translateAgentDefinition({ sourceFormat: "claude-code", files: [file("CLAUDE.md", "  ")] })).toThrow(/No importable instructions/);
    expect(() => translateAgentDefinition({ files: [file("notes.txt", "hello")] })).toThrow(/Could not determine/);
  });
});
