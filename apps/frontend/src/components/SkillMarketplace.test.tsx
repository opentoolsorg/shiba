// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SkillBundleDetail, SkillCatalogResponse } from "@shiba/shared";
import { SkillMarketplace } from "./SkillMarketplace";

const sha = "a".repeat(64);
const summary = (id: string, name: string, extra: Partial<SkillCatalogResponse["bundles"][number]> = {}): SkillCatalogResponse["bundles"][number] => ({
  id, name, summary: `${name} summary`, author: "Shiba", version: "1.0.0", tags: ["review"], requiredIntegrations: [], riskNotes: [],
  source: "local", sha256: sha, skills: [{ slug: id, name, description: "" }], updateAvailable: false, ...extra,
});
const detail = (extra: Partial<SkillBundleDetail> = {}): SkillBundleDetail => ({
  ...summary("pr-review-checklist", "PR review checklist"),
  riskNotes: ["Instructions only."],
  skills: [{ slug: "pr-review-checklist", name: "PR review checklist", description: "", instructions: "Check auth.", skillMd: "---\nname: PR review checklist\n---\n\nCheck auth.\n" }],
  ...extra,
});
const catalog = (bundles: SkillCatalogResponse["bundles"]): SkillCatalogResponse => ({ ok: true, bundles, installedOnly: [], remote: { enabled: false, status: "disabled", rejected: [] } });

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function serve(routes: (path: string, init?: RequestInit) => Response | undefined) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => routes(String(input), init) ?? Response.json({ ok: false, error: "not_found" }, { status: 404 }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("SkillMarketplace", () => {
  it("filters bundles, shows full contents and installs the reviewed checksum into the team workspace", async () => {
    const fetchMock = serve((path, init) => {
      if (path === "/api/skills/library/bundles") return Response.json(catalog([summary("pr-review-checklist", "PR review checklist"), summary("inbox-triage", "Inbox triage", { tags: ["email"] })]));
      if (path === "/api/skills/library/bundles/local/pr-review-checklist") return Response.json({ ok: true, bundle: detail() });
      if (path.endsWith("/install") && init?.method === "POST") return Response.json({ ok: true, created: true, updated: false }, { status: 201 });
      return undefined;
    });
    render(<SkillMarketplace workspaceId="ws_team" canManage />);
    expect(await screen.findByText("Inbox triage")).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText("Search bundles and skills"), { target: { value: "checklist" } });
    expect(screen.queryByText("Inbox triage")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "View contents" }));
    expect(await screen.findByText(/Check auth\./)).toBeTruthy();
    const installButton = screen.getByRole("button", { name: "Install for review" }) as HTMLButtonElement;
    expect(installButton.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("I have read these instructions"));
    fireEvent.click(installButton);
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("must activate each skill"));
    const call = fetchMock.mock.calls.find(([, init]) => init?.method === "POST")!;
    expect(String(call[0])).toBe("/api/skills/library/bundles/local/pr-review-checklist/install");
    expect(JSON.parse(String(call[1]!.body))).toEqual({ sha256: sha });
    expect(new Headers(call[1]!.headers).get("X-Shiba-Workspace")).toBe("ws_team");
  });

  it("lets members read team bundles without install controls", async () => {
    serve((path) => {
      if (path === "/api/skills/library/bundles") return Response.json(catalog([summary("pr-review-checklist", "PR review checklist")]));
      if (path === "/api/skills/library/bundles/local/pr-review-checklist") return Response.json({ ok: true, bundle: detail() });
      return undefined;
    });
    render(<SkillMarketplace workspaceId="ws_team" canManage={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "View contents" }));
    expect(await screen.findByText(/Check auth\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Install for review" })).toBeNull();
    expect(screen.queryByText("Add your own skill")).toBeNull();
  });

  it("shows the diff before saving an update", async () => {
    const installed = { version: "1.0.0", sha256: "b".repeat(64), installedAt: 1, updatedAt: 1, skills: [{ slug: "pr-review-checklist", skillId: "skill-1", status: "active" as const, version: 1, activeVersion: 1 }] };
    serve((path) => {
      if (path === "/api/skills/library/bundles") return Response.json(catalog([summary("pr-review-checklist", "PR review checklist", { installed, updateAvailable: true })]));
      if (path === "/api/skills/library/bundles/local/pr-review-checklist") return Response.json({ ok: true, bundle: detail({ installed, updateAvailable: true, changes: [{ slug: "pr-review-checklist", change: "changed", name: "PR review checklist", diff: [{ op: "remove", text: "Old step." }, { op: "add", text: "Check auth." }] }] }) });
      return undefined;
    });
    render(<SkillMarketplace canManage />);
    expect(await screen.findByText("Update available")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Review update" }));
    const diff = await screen.findByLabelText("PR review checklist diff");
    expect(diff.textContent).toContain("- Old step.");
    expect(diff.textContent).toContain("+ Check auth.");
    expect(screen.getByRole("button", { name: "Save update for review" })).toBeTruthy();
  });
});
