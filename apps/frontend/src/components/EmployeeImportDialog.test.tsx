// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AGENT_TEMPLATES } from "@shiba/shared";
import { AgentTemplatesCatalog } from "./AgentTemplatesCatalog";
import { EmployeeImportDialog } from "./EmployeeImportDialog";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** The catalog copies packs; the Import dialog on the roster takes them back in. */
function Catalog({ open, onImported }: { open: boolean; onImported: () => void }) {
  return <>
    <AgentTemplatesCatalog onUse={async () => undefined} />
    <EmployeeImportDialog open={open} onOpenChange={vi.fn()} onImported={onImported} />
  </>;
}

describe("EmployeeImportDialog", () => {
  it("copies a JSON and Markdown pack and imports it through custom-agent creation", async () => {
    let copied = "";
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async (value: string) => { copied = value; }) } });
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ agent: { id: "new-agent" } }, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const onImported = vi.fn();
    const { rerender } = render(<Catalog onImported={onImported} open={false} />);

    const copyButton = screen.getAllByRole("button", { name: "Copy pack" })[0];
    if (!copyButton) throw new Error("Expected a copy action.");
    fireEvent.click(copyButton);
    await waitFor(() => expect(copied).toContain("--- INSTRUCTIONS.md ---"));
    rerender(<Catalog onImported={onImported} open />);
    fireEvent.click(await screen.findByText("Paste import"));
    fireEvent.change(screen.getByLabelText("Template pack JSON"), { target: { value: copied } });
    fireEvent.click(screen.getByRole("button", { name: "Create employee from pack" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    const request = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(request[1].body)) as { slug: string; config: { name: string; instructions: string } };
    expect(request[0]).toBe("/api/custom-agents");
    expect(body.slug).toBe(AGENT_TEMPLATES[0]?.id);
    expect(body.config.instructions).toContain("approval must precede sandbox work");
    await waitFor(() => expect(onImported).toHaveBeenCalledOnce());
  });

  it("translates a pasted static package manifest into the reviewed bundle flow", async () => {
    const recipe = {
      format: "shiba.employee-bundle.v2", audience: "personal",
      profile: { name: "Research assistant", instructions: "Research carefully.", expectedDeliverables: [], provenance: { kind: "catalog", id: "plugin.json", revision: "1" } },
      skills: [], requirements: [], routines: [],
    };
    const request = vi.fn(async (_url: string, init?: RequestInit) => Response.json({
      recipe, previewId: "ebp-preview", digest: "d".repeat(64), expiresAt: Date.now() + 60_000,
      translation: { sourceFormat: "chatgpt", remoteMcp: [{ name: "crm", transport: "streamable-http", url: "https://mcp.example.com/mcp", configurationRequired: ["Connect and review"] }], warnings: ["Import is static and declarative."], unsupported: [] },
    }));
    vi.stubGlobal("fetch", request);
    render(<EmployeeImportDialog open onOpenChange={vi.fn()} onImported={vi.fn()} workspaceId="team-one" />);
    fireEvent.click(await screen.findByText("Import agent package manifest"));
    fireEvent.change(screen.getByLabelText("Agent package manifest JSON"), { target: { value: JSON.stringify({ name: "Research assistant", instructions: "Research carefully." }) } });
    fireEvent.change(screen.getByLabelText("Optional remote MCP JSON"), { target: { value: JSON.stringify({ mcpServers: { crm: { type: "streamable-http", url: "https://mcp.example.com/mcp" } } }) } });
    fireEvent.click(screen.getByRole("button", { name: "Review translated bundle" }));
    await screen.findByText(/Review digest:/);
    expect(screen.getByLabelText("Manifest translation report").textContent).toContain("1 remote MCP requirement");
    const [url, init] = request.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/employee-bundles/manifest-preview");
    expect(new Headers(init.headers).get("X-Shiba-Workspace")).toBe("team-one");
    expect(JSON.parse(String(init.body))).toMatchObject({
      manifestPath: "plugin.json",
      manifest: { name: "Research assistant" },
      mcp: { mcpServers: { crm: { url: "https://mcp.example.com/mcp" } } },
    });
    expect((screen.getByRole("button", { name: "Import archived employee and draft skills" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("round-trips an explicitly chosen role and required outputs through a saved bot pack", async () => {
    let copied = "";
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async (value: string) => { copied = value; }) } });
    const request = vi.fn(async (_url: string, init?: RequestInit) => init?.method === "POST"
      ? Response.json({ agent: { id: "imported" } }, { status: 201 })
      : Response.json({ agents: [{ slug: "people-partner", config: { name: "People partner", roleTemplateId: "hr", instructions: "Draft only from approved policies.", harness: "codex", expectedDeliverables: ["hr/workflow.md"] } }] }));
    vi.stubGlobal("fetch", request);
    const onImported = vi.fn();
    const { rerender } = render(<Catalog onImported={onImported} open={false} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Template category" }), { target: { value: "my" } });
    await screen.findByRole("heading", { name: /People partner/ });
    fireEvent.click(screen.getByRole("button", { name: "Copy pack" }));
    await waitFor(() => expect(copied).toContain('"roleTemplateId": "hr"'));
    rerender(<Catalog onImported={onImported} open />);
    fireEvent.click(await screen.findByText("Paste import"));
    fireEvent.change(screen.getByLabelText("Template pack JSON"), { target: { value: copied } });
    fireEvent.click(screen.getByRole("button", { name: "Create employee from pack" }));
    await screen.findByText("People partner imported as an employee.");
    expect(onImported).toHaveBeenCalledOnce();
    const write = request.mock.calls.find(([, init]) => init?.method === "POST");
    expect(write?.[0]).toBe("/api/custom-agents");
    expect(JSON.parse(String(write?.[1]?.body))).toEqual({ slug: "people-partner", config: {
      name: "People partner", roleTemplateId: "hr", instructions: "Draft only from approved policies.", harness: "codex", expectedDeliverables: ["hr/workflow.md"],
    } });
  });

  it("rejects a forged role identifier before creating an imported bot", async () => {
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    const onImported = vi.fn();
    render(<EmployeeImportDialog open onOpenChange={vi.fn()} onImported={onImported} />);
    fireEvent.click(await screen.findByText("Paste import"));
    fireEvent.change(screen.getByLabelText("Template pack JSON"), { target: { value: JSON.stringify({ template: { ...AGENT_TEMPLATES[0], roleTemplateId: "administrator" }, instructions: "Draft." }) } });
    fireEvent.click(screen.getByRole("button", { name: "Create employee from pack" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("roleTemplateId"));
    expect(request).not.toHaveBeenCalled();
    expect(onImported).not.toHaveBeenCalled();
  });
});
