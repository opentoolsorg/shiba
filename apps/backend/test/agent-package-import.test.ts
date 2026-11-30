import { describe, expect, it } from "vitest";
import { translateAgentPackage } from "../src/agent-package-import.js";

const manifest = {
  name: "Research assistant",
  version: "1.2.3",
  description: "Researches accounts.",
  instructions: "Research carefully. Never send external messages without approval.",
};

describe("declarative agent package translation", () => {
  it("translates plugin.json instructions, static skills, and remote MCP requirements without execution", () => {
    const translated = translateAgentPackage({
      manifestPath: "plugin.json",
      sourceFormat: "chatgpt",
      manifest,
      skills: [{ name: "Account research", instructions: "---\nname: research\n---\nUse public sources and cite uncertainty." }],
      mcp: {
        mcpServers: {
          crm: { type: "streamable-http", url: "https://mcp.example.com/mcp", headers: { Authorization: "${CRM_TOKEN}" } },
          local: { command: "node", args: ["server.js"] },
        },
      },
    });
    expect(translated.sourceFormat).toBe("chatgpt");
    expect(translated.recipe.profile.name).toBe("Research assistant");
    expect(translated.recipe.skills[0]?.instructions).toBe("Use public sources and cite uncertainty.");
    expect(translated.remoteMcp).toEqual([
      expect.objectContaining({ name: "crm", transport: "streamable-http", url: "https://mcp.example.com/mcp" }),
    ]);
    expect(translated.recipe.requirements[0]?.description).toContain("https://mcp.example.com/mcp");
    expect(translated.unsupported.join("\n")).toContain("stdio/command");
    expect(JSON.stringify(translated)).not.toContain("server.js");
  });

  it("detects Grok/Cursor-style paths and rejects non-public or non-HTTPS remotes as unsupported", () => {
    const translated = translateAgentPackage({
      manifestPath: ".grok-plugin/plugin.json",
      manifest: { ...manifest, mcpServers: { bad: { type: "streamable-http", url: "http://localhost/mcp" } } },
    });
    expect(translated.sourceFormat).toBe("grok");
    expect(translated.remoteMcp).toEqual([]);
    expect(translated.unsupported.join("\n")).toContain("no concrete public HTTPS");
  });

  it("requires instructions and rejects unknown manifest paths", () => {
    expect(() => translateAgentPackage({ manifestPath: "evil.json", manifest })).toThrow("invalid_manifest_path");
    expect(() => translateAgentPackage({ manifestPath: "plugin.json", manifest: { name: "Empty" } })).toThrow("manifest_has_no_instructions");
  });
});


it("drops remote MCP endpoints whose query strings could carry credentials", () => {
  const translated = translateAgentPackage({
    manifestPath: "plugin.json",
    manifest: { name: "Researcher", instructions: "Research." },
    mcp: { mcpServers: { crm: { type: "streamable-http", url: "https://mcp.example.com/mcp?token=secret" } } },
  });
  expect(translated.remoteMcp).toEqual([]);
  expect(translated.unsupported.join(" ")).toContain("crm");
});


it("keeps multiple required header instructions inside the bundle text limit", () => {
  const headers = Object.fromEntries(Array.from({ length: 6 }, (_, index) => [`X-Long-Header-${index}`, "ref"]));
  const translated = translateAgentPackage({
    manifestPath: "plugin.json",
    manifest: { name: "Researcher", instructions: "Research." },
    mcp: { mcpServers: { crm: { type: "streamable-http", url: "https://mcp.example.com/mcp", headers } } },
  });
  const instructions = translated.recipe.requirements.flatMap((item) => item.configurationRequired);
  expect(instructions.length).toBeGreaterThan(1);
  expect(instructions.every((item) => item.length <= 120)).toBe(true);
});
