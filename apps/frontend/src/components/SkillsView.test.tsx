// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SkillsView } from "./SkillsView";

const serverSkill = (overrides: Record<string, unknown> = {}) => ({
  id: "skill-aaaaaaaaaaaaaaaaaaaaaaaa", version: 1, status: "draft", owned: true,
  name: "Imported", instructions: "Original notes", createdAt: 1, updatedAt: 1, ...overrides,
});
const localStorageMock = (entries: Record<string, string> = {}) => {
  const values = new Map(Object.entries(entries));
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
  vi.stubGlobal("localStorage", storage);
  return values;
};
const json = (value: unknown, status = 200) => Response.json(value, { status });
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
};
function renderRunAttachedSkills() {
  render(<SkillsView />);
  fireEvent.click(screen.getByRole("radio", { name: "For one task" }));
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("SkillsView recovery and draft races", () => {
  it("rerenders an initial load error and retries successfully", async () => {
    localStorageMock();
    let reads = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/v1/extensions/skills")) return json([]);
      if (url === "/api/skills/library") return json({ ok: true, skills: [] });
      if (url.includes("/api/founder-skills")) return json({ skills: [] });
      reads += 1;
      return reads === 1 ? json({ error: "temporarily unavailable" }, 503) : json({ skills: [serverSkill({ name: "Recovered" })] });
    }));
    renderRunAttachedSkills();
    expect((await screen.findByRole("alert")).textContent).toContain("temporarily unavailable");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Recovered")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("imports legacy notes and source as a draft without deleting or activating the local record", async () => {
    const local = localStorageMock({
      "shiba-skills-v1": JSON.stringify([{ id: "brief", name: "Brief writing", notes: "Keep it concise.", repoUrl: "https://github.com/acme/brief" }]),
    });
    const requests: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input); const method = init?.method ?? "GET";
      if (url.startsWith("/api/v1/extensions/skills")) return json([]);
      if (url === "/api/skills/library") return json({ ok: true, skills: [] });
      const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : undefined;
      requests.push({ url, method, body });
      if (url.includes("/api/founder-skills")) return json({ skills: [] });
      return method === "GET" ? json({ skills: [] }) : json({ skill: serverSkill({ name: String(body?.name), instructions: String(body?.instructions), sourceUrl: body?.sourceUrl }) }, 201);
    }));
    renderRunAttachedSkills();
    fireEvent.click(await screen.findByRole("button", { name: "Import legacy skills as drafts" }));
    await screen.findByRole("status");
    await waitFor(() => expect(screen.getByText("draft · v1")).toBeTruthy());
    expect(requests.find((request) => request.method === "POST")?.body).toMatchObject({
      name: "Brief writing",
      instructions: "Keep it concise.\n\nLegacy source: https://github.com/acme/brief",
      sourceUrl: "https://github.com/acme/brief",
    });
    expect(screen.queryByRole("button", { name: "Activate reviewed version" })).toBeNull();
    expect(JSON.parse(local.get("shiba-skills-v1")!)).toEqual([
      { id: "brief", name: "Brief writing", notes: "Keep it concise.", repoUrl: "https://github.com/acme/brief" },
    ]);
  });

  it("does not clear newer editor changes when an earlier save completes", async () => {
    localStorageMock();
    const post = deferred<Response>();
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/v1/extensions/skills")) return json([]);
      if (url === "/api/skills/library") return json({ ok: true, skills: [] });
      if (url.includes("/api/founder-skills")) return json({ skills: [] });
      if (init?.method === "POST") return post.promise;
      return json({ skills: [] });
    }));
    renderRunAttachedSkills();
    fireEvent.click(screen.getByRole("button", { name: "New skill" }));
    fireEvent.change(await screen.findByLabelText("Skill name"), { target: { value: "First version" } });
    fireEvent.change(screen.getByLabelText("Skill instructions"), { target: { value: "First instructions" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    fireEvent.change(screen.getByLabelText("Skill name"), { target: { value: "New unsaved edit" } });
    fireEvent.change(screen.getByLabelText("Skill instructions"), { target: { value: "New unsaved instructions" } });
    post.resolve(json({ skill: serverSkill({ name: "First version", instructions: "First instructions" }) }, 201));
    await waitFor(() => expect((screen.getByLabelText("Skill name") as HTMLInputElement).value).toBe("New unsaved edit"));
    expect((screen.getByLabelText("Skill instructions") as HTMLTextAreaElement).value).toBe("New unsaved instructions");
  });

  it("ignores a late history response after selecting another skill", async () => {
    localStorageMock();
    const alpha = deferred<Response>(); const beta = deferred<Response>();
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/v1/extensions/skills")) return json([]);
      if (url === "/api/skills/library") return json({ ok: true, skills: [] });
      if (url.includes("/api/founder-skills")) return json({ skills: [] });
      if (url.startsWith("/api/skills?") ) return json({ skills: [
        serverSkill({ id: "skill-aaaaaaaaaaaaaaaaaaaaaaaa", name: "Alpha", instructions: "Current alpha" }),
        serverSkill({ id: "skill-bbbbbbbbbbbbbbbbbbbbbbbb", name: "Beta", instructions: "Current beta" }),
      ] });
      if (url.includes("skill-aaaaaaaaaaaaaaaaaaaaaaaa/versions")) return alpha.promise;
      if (url.includes("skill-bbbbbbbbbbbbbbbbbbbbbbbb/versions")) return beta.promise;
      return json({ skills: [] });
    }));
    renderRunAttachedSkills();
    await screen.findByText("Alpha");
    const versionButtons = screen.getAllByRole("button", { name: "Versions" });
    fireEvent.click(versionButtons[0]!);
    fireEvent.click(versionButtons[1]!);
    beta.resolve(json({ versions: [{ version: 1, name: "Beta", instructions: "Beta prior instructions", createdAt: 1 }] }));
    expect(await screen.findByText("Beta prior instructions")).toBeTruthy();
    alpha.resolve(json({ versions: [{ version: 1, name: "Alpha", instructions: "Alpha stale instructions", createdAt: 1 }] }));
    await waitFor(() => expect(screen.queryByText("Alpha stale instructions")).toBeNull());
    const betaRow = screen.getByText("Beta").closest("li");
    expect(betaRow).not.toBeNull();
    expect(within(betaRow!).getByText("Beta prior instructions")).toBeTruthy();
  });
});

describe("team-scoped skill review", () => {
  it("opens founder review drafts deliberately within the same team scope", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => String(input) === "/api/founder-skills" ? json({ skills: [{
      id: "founder-stripe-revenue-pulse", name: "Founder revenue", description: "Review draft", author: "Shiba",
      schedule: { label: "Daily", cron: "0 9 * * *", timezone: "UTC" }, integrationCatalogIds: ["stripe"], requiresSensitiveApproval: false,
    }] }) : json({ skills: [] }));
    vi.stubGlobal("fetch", fetcher); render(<SkillsView workspaceRole="owner" workspaceId={workspaceA} actorId="owner@example.com" />);
    expect(fetcher.mock.calls.some(([url]) => String(url) === "/api/founder-skills")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Founder templates" }));
    expect(await screen.findByRole("button", { name: "Schedule review drafts: Founder revenue" })).toBeTruthy();
    for (const [, init] of fetcher.mock.calls) expect(new Headers(init?.headers).get("X-Shiba-Workspace")).toBe(workspaceA);
    expect(screen.queryByRole("button", { name: /Review employee setup:/ })).toBeNull();
  });
  const workspaceA = `ws_${"a".repeat(24)}`, workspaceB = `ws_${"b".repeat(24)}`;
  it("installs a curated template as a scoped draft without activation", async () => {
    let installed = false;
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") { installed = true; return json({ skill: { status: "draft" } }, 201); }
      if (String(input) === "/api/skills/library") return json({ skills: [{ slug: "checklist", name: "Team checklist template", summary: "Review changes", version: 1, installed, installedStatus: "draft" }] });
      return json({ skills: installed ? [serverSkill({ name: "Installed checklist" })] : [] });
    }); vi.stubGlobal("fetch", fetcher);
    render(<SkillsView workspaceRole="owner" workspaceId={workspaceA} />);
    fireEvent.click(await screen.findByRole("button", { name: "Browse templates" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add draft of Team checklist template" }));
    await screen.findByText("Installed checklist");
    const mutations = fetcher.mock.calls.filter((call) => call[1]?.method === "POST");
    expect(mutations).toHaveLength(1); expect(mutations[0]?.[0]).toBe("/api/skills/library/checklist/install");
    for (const [, init] of fetcher.mock.calls) expect(new Headers(init?.headers).get("X-Shiba-Workspace")).toBe(workspaceA);
    expect(screen.queryByRole("button", { name: "Activate reviewed version" })).toBeNull();
  });

  it("edits an owned version with CAS and retains unsaved answers after a conflict", async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => init?.method === "PATCH" ? json({ error: "version_conflict" }, 409) : json({ skills: [serverSkill({ sourceUrl: "https://example.test/provenance" })] }));
    vi.stubGlobal("fetch", fetcher); render(<SkillsView workspaceRole="admin" workspaceId={workspaceA} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit version" }));
    fireEvent.change(screen.getByLabelText("Skill instructions"), { target: { value: "My newer unsaved instructions" } });
    fireEvent.click(screen.getByRole("button", { name: "Save new draft version" }));
    expect((await screen.findByRole("alert")).textContent).toContain("version_conflict");
    expect((screen.getByLabelText("Skill instructions") as HTMLTextAreaElement).value).toBe("My newer unsaved instructions");
    const patch = fetcher.mock.calls.find((call) => call[1]?.method === "PATCH");
    expect(JSON.parse(String(patch?.[1]?.body))).toMatchObject({ expectedVersion: 1, sourceUrl: "https://example.test/provenance" });
  });

  it("keeps member configuration controls hidden and opens instruction skills in the same workspace", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => String(input).startsWith("/api/v1/extensions/skills") ? json([]) : json({ skills: [serverSkill({ name: "Shared active", status: "active", activeVersion: 1, owned: false })] }));
    vi.stubGlobal("fetch", fetcher); render(<SkillsView workspaceRole="member" workspaceId={workspaceA} />);
    await screen.findByText("Shared active");
    for (const name of ["Browse templates", "Founder templates", "Edit version", "Mark reviewed", "Activate reviewed version", "Disable"]) expect(screen.queryByRole("button", { name })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "For all work" }));
    await waitFor(() => expect(fetcher.mock.calls.some((call) => String(call[0]).includes("/api/v1/extensions/skills?view=workspace"))).toBe(true));
    expect(screen.queryByRole("button", { name: "New skill" })).toBeNull();
    for (const [, init] of fetcher.mock.calls as unknown as Array<[RequestInfo | URL, RequestInit]>) expect(new Headers(init?.headers).get("X-Shiba-Workspace")).toBe(workspaceA);
  });

  it("lets a member save and edit private drafts without review, activation, or disable controls", async () => {
    let saved: Record<string, unknown> | null = null;
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") { saved = serverSkill({ name: "My checklist", instructions: "Private notes" }); return json({ skill: saved }, 201); }
      if (init?.method === "PATCH") return json({ skill: serverSkill({ name: "My checklist", instructions: "Sharper notes", version: 2 }) });
      return json({ skills: saved ? [saved] : [] });
    }); vi.stubGlobal("fetch", fetcher);
    render(<SkillsView workspaceRole="member" workspaceId={workspaceA} actorId="member@example.com" />);
    fireEvent.click(screen.getByRole("button", { name: "New skill" }));
    expect(await screen.findByRole("heading", { name: "New private draft" })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText("Skill name"));
    fireEvent.change(screen.getByLabelText("Skill name"), { target: { value: "My checklist" } });
    fireEvent.change(screen.getByLabelText("Skill instructions"), { target: { value: "Private notes" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(await screen.findByText(/Only you can see it/)).toBeTruthy();
    // A saved draft closes the form, and the keyboard goes on from the button that opened it.
    expect(screen.queryByLabelText("Skill name")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "New skill" }));
    expect(screen.getByText("Private notes")).toBeTruthy();
    for (const name of ["Mark reviewed", "Activate reviewed version", "Disable"]) expect(screen.queryByRole("button", { name })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit version" }));
    fireEvent.change(screen.getByLabelText("Skill instructions"), { target: { value: "Sharper notes" } });
    fireEvent.click(screen.getByRole("button", { name: "Save new draft version" }));
    await screen.findByText("Sharper notes");
    const writes = fetcher.mock.calls.filter((call) => call[1]?.method && call[1].method !== "GET");
    expect(writes.map(([url, init]) => [String(url), init?.method])).toEqual([["/api/skills", "POST"], ["/api/skills/skill-aaaaaaaaaaaaaaaaaaaaaaaa", "PATCH"]]);
    expect(JSON.parse(String(writes[1]?.[1]?.body))).toMatchObject({ expectedVersion: 1, instructions: "Sharper notes" });
    for (const [, init] of fetcher.mock.calls) expect(new Headers(init?.headers).get("X-Shiba-Workspace")).toBe(workspaceA);
  });

  it("shows the server's manager-only reason instead of a raw refusal code", async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => init?.method === "POST"
      ? json({ ok: false, error: "workspace_manager_required", message: "Only workspace owners and admins can review, activate, disable, or publish skills." }, 403)
      : json({ skills: [] }));
    vi.stubGlobal("fetch", fetcher); render(<SkillsView workspaceRole="admin" workspaceId={workspaceA} />);
    fireEvent.click(screen.getByRole("button", { name: "New skill" }));
    fireEvent.change(await screen.findByLabelText("Skill name"), { target: { value: "Checklist" } });
    fireEvent.change(screen.getByLabelText("Skill instructions"), { target: { value: "Notes" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Only workspace owners and admins can review, activate, disable, or publish skills.");
  });

  it("loads team bundle drafts with explicit scope and requires separate review and activation clicks", async () => {
    let status = "draft";
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "POST") { status = url.endsWith("/review") ? "review" : "active"; return json({ skill: serverSkill({ status }) }); }
      return json({ skills: [serverSkill({ status })] });
    }); vi.stubGlobal("fetch", fetcher);
    render(<SkillsView workspaceRole="owner" workspaceId={workspaceA} actorId="owner@example.com" />);
    await screen.findByText("Imported");
    expect(fetcher.mock.calls).toHaveLength(1);
    expect(fetcher.mock.calls[0]?.[0]).toBe("/api/skills?limit=25");
    expect(screen.queryByRole("button", { name: "Activate reviewed version" })).toBeNull();
    // The exact text is on screen, not behind a fold, while it waits for a decision.
    expect(screen.getByText("Original notes").closest("details")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mark reviewed" }));
    await screen.findByRole("button", { name: "Activate reviewed version" });
    expect(fetcher.mock.calls.filter((call) => call[1]?.method === "POST")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Activate reviewed version" }));
    await screen.findByText(/Reviewed version activated/);
    for (const [, init] of fetcher.mock.calls) expect(new Headers(init?.headers).get("X-Shiba-Workspace")).toBe(workspaceA);
    for (const [, init] of fetcher.mock.calls.filter((call) => call[1]?.method === "POST")) expect(JSON.parse(String(init?.body))).toEqual({ version: 1, reviewedInstructions: "Original notes" });
    expect(fetcher.mock.calls.every((call) => String(call[0]).startsWith("/api/skills"))).toBe(true);
  });

  it("synchronously clears the prior workspace and aborts its requests before late output arrives", async () => {
    const old = deferred<Response>();
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => new Headers(init?.headers).get("X-Shiba-Workspace") === workspaceA ? old.promise : json({ skills: [serverSkill({ name: "Team B only" })] }));
    vi.stubGlobal("fetch", fetcher);
    const view = render(<SkillsView workspaceRole="owner" workspaceId={workspaceA} actorId="owner@example.com" />);
    fireEvent.click(screen.getByRole("button", { name: "New skill" }));
    fireEvent.change(screen.getByLabelText("Skill instructions"), { target: { value: "Workspace A unsaved notes" } });
    view.rerender(<SkillsView workspaceRole="owner" workspaceId={workspaceB} actorId="owner@example.com" />);
    expect(screen.queryByLabelText("Skill instructions")).toBeNull();
    expect((fetcher.mock.calls[0]?.[1]?.signal as AbortSignal).aborted).toBe(true);
    await screen.findByText("Team B only");
    await act(async () => { old.resolve(json({ skills: [serverSkill({ name: "Team A secret" })] })); });
    expect(screen.queryByText("Team A secret")).toBeNull(); expect(screen.getByText("Team B only")).toBeTruthy();
  });

  it("drops team drafts immediately when the verified actor changes within the same workspace", async () => {
    const next = deferred<Response>();
    const fetcher = vi.fn().mockResolvedValueOnce(json({ skills: [serverSkill({ name: "Actor A draft" })] })).mockReturnValueOnce(next.promise); vi.stubGlobal("fetch", fetcher);
    const view = render(<SkillsView workspaceRole="owner" workspaceId={workspaceA} actorId="a@example.com" />); await screen.findByText("Actor A draft");
    view.rerender(<SkillsView workspaceRole="owner" workspaceId={workspaceA} actorId="b@example.com" />);
    expect(screen.queryByText("Actor A draft")).toBeNull();
    await act(async () => { next.resolve(json({ skills: [] })); });
    expect(screen.queryByText("Actor A draft")).toBeNull();
  });

  it("shows permission/version refusals without activating, and clears cached records on revocation", async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => init?.method === "POST" ? json({ error: "workspace_access_revoked" }, 403) : json({ skills: [serverSkill({ status: "review" })] }));
    vi.stubGlobal("fetch", fetcher); render(<SkillsView workspaceRole="owner" workspaceId={workspaceA} />); await screen.findByText("Imported");
    fireEvent.click(screen.getByRole("button", { name: "Activate reviewed version" }));
    expect((await screen.findByRole("alert")).textContent).toContain("workspace_access_revoked");
    expect(screen.queryByText("Imported")).toBeNull(); expect(screen.queryByText("Original notes")).toBeNull();
    expect(fetcher.mock.calls.filter((call) => call[1]?.method === "POST")).toHaveLength(1);
  });

  it("never gives a shared non-owner skill review or activation controls", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ skills: [serverSkill({ owned: false, status: "active" })] })));
    render(<SkillsView workspaceRole="owner" workspaceId={workspaceA} />); await screen.findByText("Imported");
    expect(screen.queryByRole("button", { name: "Mark reviewed" })).toBeNull(); expect(screen.queryByRole("button", { name: "Activate reviewed version" })).toBeNull(); expect(screen.queryByRole("button", { name: "Disable" })).toBeNull();
  });

  it("keeps history and pagination inside the explicit team scope", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => String(input).includes("versions") ? json({ versions: [{ version: 1, name: "Prior", instructions: "Prior approved context" }] }) : String(input).includes("cursor=25") ? json({ skills: [serverSkill({ id: "second", name: "Second page" })] }) : json({ skills: [serverSkill()], nextCursor: "25" }));
    vi.stubGlobal("fetch", fetcher); render(<SkillsView workspaceRole="owner" workspaceId={workspaceA} />); await screen.findByText("Imported");
    fireEvent.click(screen.getByRole("button", { name: "Versions" })); await screen.findByText("Prior approved context");
    fireEvent.click(screen.getByRole("button", { name: "Load more skills" })); await screen.findByText("Second page");
    for (const call of fetcher.mock.calls as unknown as Array<[RequestInfo | URL, RequestInit]>) expect(new Headers(call[1]?.headers).get("X-Shiba-Workspace")).toBe(workspaceA);
  });

  it("links to instruction extensions in Integrations only when navigation is wired", async () => {
    localStorageMock();
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/v1/extensions/skills")) return json([]);
      if (url === "/api/skills/library") return json({ ok: true, skills: [] });
      if (url.includes("/api/founder-skills")) return json({ skills: [] });
      return json({ skills: [] });
    }));
    const onNavigate = vi.fn();
    const { unmount } = render(<SkillsView />);
    fireEvent.click(screen.getByRole("radio", { name: "For one task" }));
    expect(screen.queryByRole("button", { name: "Open Apps" })).toBeNull();
    unmount();

    render(<SkillsView onNavigate={onNavigate} />);
    fireEvent.click(screen.getByRole("radio", { name: "For one task" }));
    fireEvent.click(screen.getByRole("button", { name: "Open Apps" }));
    expect(onNavigate).toHaveBeenCalledWith("integrations");
  });

  it("puts the saved skills first in a team, and links to Apps", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ skills: [] })));
    const onNavigate = vi.fn();
    render(<SkillsView workspaceRole="owner" workspaceId={workspaceA} onNavigate={onNavigate} />);
    fireEvent.click(screen.getByRole("button", { name: "Open Apps" }));
    expect(onNavigate).toHaveBeenCalledWith("integrations");
    const headings = (await screen.findAllByRole("heading")).map((heading) => heading.textContent);
    // One title, then the saved skills, then the templates. The form is closed.
    expect(headings.filter((heading) => heading !== "No skills yet")).toEqual(["Skills", "Saved skills", "Templates"]);
  });
});
