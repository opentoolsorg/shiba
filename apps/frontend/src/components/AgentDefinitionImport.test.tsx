// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { validateEmployeeBundle } from "@shiba/shared";
import { AgentDefinitionImport } from "./AgentDefinitionImport";
import { EmployeeBundleReview } from "./EmployeeBundleReview";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const recipe = () => validateEmployeeBundle({
  format: "shiba.employee-bundle.v2", audience: "personal",
  profile: { name: "Imported reviewer", instructions: "Review only supplied evidence.", harness: "codex", roleTemplateId: "engineering", expectedDeliverables: [] },
  skills: [], requirements: [], routines: [], notes: [],
  toolGrants: [{ source: "integrations.execute", capabilityId: "mcp:shiba:integrations.execute", approval: "needs-approval" }],
});

describe("agent definition import", () => {
  it("posts pasted source files for translation and returns a reviewable bundle", async () => {
    const request = vi.fn(async () => Response.json({
      recipe: recipe(), previewId: "ebp-preview", digest: "d".repeat(64), expiresAt: Date.now() + 60_000,
      translation: { sourceFormat: "codex", toolGrants: recipe().toolGrants, notes: [], warnings: [], unsupported: [] },
    }));
    vi.stubGlobal("fetch", request);
    const onTranslated = vi.fn();
    render(<AgentDefinitionImport workspaceId="team-one" onTranslated={onTranslated} />);
    fireEvent.change(screen.getByLabelText("Agent definition source format"), { target: { value: "codex" } });
    fireEvent.change(screen.getByLabelText("Pasted source file path"), { target: { value: "AGENTS.md" } });
    fireEvent.change(screen.getByLabelText("Pasted agent definition content"), { target: { value: "Inspect evidence before acting." } });
    fireEvent.click(screen.getByRole("button", { name: "Add pasted file" }));
    fireEvent.click(screen.getByRole("button", { name: "Review parsed employee bundle" }));
    await waitFor(() => expect(onTranslated).toHaveBeenCalledWith(recipe(), expect.objectContaining({ sourceFormat: "codex" })));
    const [url, init] = request.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/employee-bundles/definition-preview");
    expect(new Headers(init.headers).get("X-Shiba-Workspace")).toBe("team-one");
    expect(JSON.parse(String(init.body))).toMatchObject({ sourceFormat: "codex", files: [{ path: "AGENTS.md", content: "Inspect evidence before acting." }] });
  });

  it("shows honest backend parse errors instead of importing malformed input", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "config.toml is malformed TOML" }, { status: 400 })));
    const onTranslated = vi.fn();
    render(<AgentDefinitionImport onTranslated={onTranslated} />);
    fireEvent.change(screen.getByLabelText("Pasted agent definition content"), { target: { value: "broken" } });
    fireEvent.click(screen.getByRole("button", { name: "Add pasted file" }));
    fireEvent.click(screen.getByRole("button", { name: "Review parsed employee bundle" }));
    expect((await screen.findByRole("alert")).textContent).toContain("malformed TOML");
    expect(onTranslated).not.toHaveBeenCalled();
  });

  it("shows imported grants as approval-required in the bundle review", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => Response.json({
      recipe: JSON.parse(String(init?.body)).recipe, previewId: "ebp-preview", digest: "d".repeat(64), expiresAt: Date.now() + 60_000,
    })));
    render(<EmployeeBundleReview recipe={recipe()} onClose={vi.fn()} onImported={vi.fn()} />);
    expect(screen.getByText("Imported tool grants require approval")).toBeTruthy();
    expect(screen.getByText(/integrations\.execute/)).toBeTruthy();
    expect(screen.getByText(/needs approval before execution/)).toBeTruthy();
    expect(await screen.findByText(/Review digest:/)).toBeTruthy();
  });
});
