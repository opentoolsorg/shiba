// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfirmHost } from "../ui/ConfirmDialog";
import { ProjectsView } from "./ProjectsView";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

const project = {
  id: "p1",
  workspaceId: "ws",
  name: "Release preparation",
  createdAt: 1,
  fileCount: 0,
  noteCount: 0,
};
const file = {
  id: "f1",
  workspaceId: "ws",
  scope: "personal",
  folderId: null,
  name: "brief.md",
  mime: "text/markdown",
  size: 10,
  sha256: "abc",
  projectId: null,
  version: 1,
  createdBy: "owner",
  createdAt: 1,
  updatedAt: 1,
  ingestion: { state: "done" },
};
const note = {
  id: "n1",
  workspaceId: "ws",
  scope: "personal",
  title: "Launch notes",
  projectId: null,
  version: 1,
  createdBy: "owner",
  createdAt: 1,
  updatedAt: 1,
  ingestion: { state: "done" },
};

function api(
  projects: Array<typeof project> = [project],
  detailOnly: Array<typeof project> = [],
) {
  const rows = [...projects];
  const membershipCalls: Array<{ resourceKind: string; resourceId: string; assign: boolean }> = [];
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/membership")) {
      membershipCalls.push(
        JSON.parse(String(init?.body)) as {
          resourceKind: string;
          resourceId: string;
          assign: boolean;
        },
      );
      return Response.json({ project, files: [{ ...file, projectId: project.id }], notes: [] });
    }
    if (url === "/api/projects") {
      if (init?.method === "POST") {
        const payload = JSON.parse(String(init.body)) as { name?: string };
        const created = { ...project, id: "created-project", name: payload.name ?? "Untitled" };
        rows.unshift(created);
        return Response.json({ project: created });
      }
      return Response.json({ projects: rows });
    }
    if (url.startsWith("/api/projects/")) {
      const projectId = decodeURIComponent(url.split("/").at(-1) ?? "");
      const selectedProject =
        rows.find((item) => item.id === projectId) ??
        detailOnly.find((item) => item.id === projectId);
      if (!selectedProject)
        return Response.json({ error: "Project unavailable." }, { status: 404 });
      return Response.json({ project: selectedProject, files: [], notes: [] });
    }
    if (url.startsWith("/api/files"))
      return Response.json({ files: url.includes("personal") ? [file] : [] });
    if (url.startsWith("/api/notes"))
      return Response.json({ notes: url.includes("personal") ? [note] : [] });
    return Response.json({ error: "Not found." }, { status: 404 });
  });
  vi.stubGlobal("fetch", mock);
  return { mock, membershipCalls };
}

describe("ProjectsView", () => {
  it("explains the empty state only after the list has loaded", async () => {
    api([]);
    render(<ProjectsView />);
    expect(screen.queryByText("No projects yet")).toBeNull();
    expect(await screen.findByText("No projects yet")).toBeTruthy();
  });

  it("lists projects and their counts without the empty state", async () => {
    api();
    render(<ProjectsView />);
    expect(await screen.findByText("Release preparation")).toBeTruthy();
    expect(await screen.findByLabelText("Project detail")).toBeTruthy();
    expect(screen.queryByText("No projects yet")).toBeNull();
  });

  it("adds an available file to the selected project", async () => {
    const { membershipCalls } = api();
    render(<ProjectsView />);
    fireEvent.change(await screen.findByLabelText("Choose file to add"), {
      target: { value: "f1" },
    });
    const addFile = screen.getAllByRole("button", { name: "Add" }).at(0);
    expect(addFile).toBeTruthy();
    fireEvent.click(addFile as HTMLElement);
    await waitFor(() =>
      expect(membershipCalls).toEqual([{ resourceKind: "file", resourceId: "f1", assign: true }]),
    );
  });

  it("restores the project query and records project selection in the URL", async () => {
    const secondProject = { ...project, id: "p2", name: "Launch evidence" };
    window.history.replaceState(null, "", "/projects/?project=p2");
    api([project, secondProject]);
    render(<ProjectsView />);

    expect(screen.queryByText("Choose a project.")).toBeNull();
    await waitFor(() =>
      expect((screen.getByLabelText("Rename project") as HTMLInputElement).value).toBe(
        "Launch evidence",
      ),
    );
    expect(
      screen.getByRole("button", { name: /Launch evidence/ }).getAttribute("aria-current"),
    ).toBe("page");

    fireEvent.click(screen.getByRole("button", { name: /Release preparation/ }));
    await waitFor(() =>
      expect(new URLSearchParams(window.location.search).get("project")).toBe("p1"),
    );
    await waitFor(() =>
      expect((screen.getByLabelText("Rename project") as HTMLInputElement).value).toBe(
        "Release preparation",
      ),
    );
  });

  it("follows project popstate navigation", async () => {
    const secondProject = { ...project, id: "p2", name: "Launch evidence" };
    api([project, secondProject]);
    render(<ProjectsView />);
    await waitFor(() =>
      expect((screen.getByLabelText("Rename project") as HTMLInputElement).value).toBe(
        "Release preparation",
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: /Launch evidence/ }));
    await waitFor(() =>
      expect((screen.getByLabelText("Rename project") as HTMLInputElement).value).toBe(
        "Launch evidence",
      ),
    );
    expect(new URLSearchParams(window.location.search).get("project")).toBe("p2");

    act(() => {
      window.history.replaceState(null, "", "/projects/");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await waitFor(() =>
      expect((screen.getByLabelText("Rename project") as HTMLInputElement).value).toBe(
        "Release preparation",
      ),
    );
    expect(new URLSearchParams(window.location.search).get("project")).toBeNull();
  });

  it("deep-links a newly created project", async () => {
    api([]);
    render(<ProjectsView />);
    fireEvent.change(await screen.findByLabelText("Project name"), {
      target: { value: "Launch plan" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() =>
      expect(new URLSearchParams(window.location.search).get("project")).toBe("created-project"),
    );
    await waitFor(() =>
      expect((screen.getByLabelText("Rename project") as HTMLInputElement).value).toBe(
        "Launch plan",
      ),
    );
  });

  it("clears a stale project query after falling back to an available project", async () => {
    window.history.replaceState(null, "", "/projects/?project=missing");
    api();
    render(<ProjectsView />);

    await waitFor(() =>
      expect((screen.getByLabelText("Rename project") as HTMLInputElement).value).toBe(
        "Release preparation",
      ),
    );
    expect(new URLSearchParams(window.location.search).get("project")).toBeNull();
    expect(screen.queryByText("Project unavailable.")).toBeNull();
  });

  it("loads a deep-linked project that is missing from the first list page", async () => {
    const beyond = { ...project, id: "p-beyond", name: "Beyond the first page" };
    window.history.replaceState(null, "", "/projects/?project=p-beyond");
    api([project], [beyond]);
    render(<ProjectsView />);

    await waitFor(() =>
      expect((screen.getByLabelText("Rename project") as HTMLInputElement).value).toBe(
        "Beyond the first page",
      ),
    );
    // The selector survives: the project exists, just outside the first page.
    expect(new URLSearchParams(window.location.search).get("project")).toBe("p-beyond");
    expect(
      screen.getByRole("button", { name: /Beyond the first page/ }).getAttribute("aria-current"),
    ).toBe("page");
    expect(screen.queryByText("Project unavailable.")).toBeNull();
  });

  it("carries the workspace in project links inside a team workspace only", async () => {
    const workspaceId = `ws_${"a".repeat(24)}`;
    const secondProject = { ...project, id: "p2", name: "Launch evidence" };
    api([project, secondProject]);
    const { unmount } = render(<ProjectsView workspaceId={workspaceId} />);

    fireEvent.click(await screen.findByRole("button", { name: /Launch evidence/ }));
    await waitFor(() =>
      expect(new URLSearchParams(window.location.search).get("project")).toBe("p2"),
    );
    expect(new URLSearchParams(window.location.search).get("workspace")).toBe(workspaceId);
    unmount();

    api([project, secondProject]);
    render(<ProjectsView />);
    fireEvent.click(await screen.findByRole("button", { name: /Launch evidence/ }));
    await waitFor(() =>
      expect(new URLSearchParams(window.location.search).get("project")).toBe("p2"),
    );
    expect(new URLSearchParams(window.location.search).get("workspace")).toBeNull();
  });

  it("keeps a foreign workspace link intact for routing while falling back", async () => {
    const workspaceId = `ws_${"b".repeat(24)}`;
    window.history.replaceState(null, "", `/projects/?project=missing&workspace=${workspaceId}`);
    api();
    render(<ProjectsView />);

    await waitFor(() =>
      expect((screen.getByLabelText("Rename project") as HTMLInputElement).value).toBe(
        "Release preparation",
      ),
    );
    // The app route — not this view — decides whether the link's workspace can
    // open; destroying the selector here would break that handoff.
    expect(new URLSearchParams(window.location.search).get("project")).toBe("missing");
    expect(new URLSearchParams(window.location.search).get("workspace")).toBe(workspaceId);
  });

  it("links to files and notes only when navigation is wired", async () => {
    api([]);
    const onNavigate = vi.fn();
    const { unmount } = render(<ProjectsView />);
    await screen.findByText("No projects yet");
    expect(screen.queryByRole("button", { name: "Browse files" })).toBeNull();
    unmount();

    render(<ProjectsView onNavigate={onNavigate} />);
    fireEvent.click(await screen.findByRole("button", { name: "Browse files" }));
    fireEvent.click(screen.getByRole("button", { name: "Open notes" }));
    expect(onNavigate.mock.calls).toEqual([["files"], ["notes"]]);
  });

  describe("when an answer comes after the person chose another project", () => {
    const other = { ...project, id: "p2", name: "Hiring" };
    const nameField = () => screen.queryByLabelText<HTMLInputElement>("Rename project")?.value;

    it("shows the chosen project only", async () => {
      const { mock } = api([project, other]);
      const answerNow = mock.getMockImplementation()!;
      let answerFirst = () => {};
      mock.mockImplementation((input, init) => String(input) === "/api/projects/p1"
        ? new Promise((resolve) => { answerFirst = () => resolve(answerNow(input, init)); })
        : answerNow(input, init));
      render(<ProjectsView />);
      fireEvent.click(await screen.findByRole("button", { name: /Hiring/ }));
      await waitFor(() => expect(nameField()).toBe("Hiring"));
      await act(async () => answerFirst());
      expect(nameField()).toBe("Hiring");
      // While the next project loads, the one before it must not take a rename or a delete.
      fireEvent.click(screen.getByRole("button", { name: /Release preparation/ }));
      expect(nameField()).toBeUndefined();
      expect(screen.getByText("Loading project…")).toBeTruthy();
    });

    it("keeps the chosen project open after the other one is deleted", async () => {
      const { mock } = api([project, other]);
      const answerNow = mock.getMockImplementation()!;
      let deleted = () => {};
      mock.mockImplementation((input, init) => init?.method === "DELETE"
        ? new Promise((resolve) => { deleted = () => resolve(Response.json({ ok: true })); })
        : answerNow(input, init));
      render(<><ConfirmHost /><ProjectsView /></>);
      await waitFor(() => expect(nameField()).toBe("Release preparation"));
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
      fireEvent.click(await screen.findByRole("button", { name: "Delete project" }));
      await waitFor(() => expect(mock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(true));
      fireEvent.click(screen.getByRole("button", { name: /Hiring/ }));
      await waitFor(() => expect(nameField()).toBe("Hiring"));
      await act(async () => deleted());
      expect(nameField()).toBe("Hiring");
      expect(new URLSearchParams(window.location.search).get("project")).toBe("p2");
    });

    it("keeps the name that the person types for the chosen project after the other one is renamed", async () => {
      const { mock } = api([project, other]);
      const answerNow = mock.getMockImplementation()!;
      let renamed = () => {};
      mock.mockImplementation((input, init) => init?.method === "PATCH"
        ? new Promise((resolve) => { renamed = () => resolve(Response.json({ project: { ...project, name: "Release" } })); })
        : answerNow(input, init));
      render(<ProjectsView />);
      fireEvent.change(await screen.findByLabelText("Rename project"), { target: { value: "Release" } });
      fireEvent.click(screen.getByRole("button", { name: "Rename" }));
      await waitFor(() => expect(mock.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(true));
      fireEvent.click(screen.getByRole("button", { name: /Hiring/ }));
      await waitFor(() => expect(nameField()).toBe("Hiring"));
      fireEvent.change(screen.getByLabelText("Rename project"), { target: { value: "Hiring 2027" } });
      await act(async () => renamed());
      expect(nameField()).toBe("Hiring 2027");
    });
  });

  it("shows the last answer at once when the person returns, and asks again", async () => {
    const { mock } = api();
    const { unmount } = render(<ProjectsView />);
    await screen.findByLabelText("Rename project");
    unmount();

    mock.mockClear();
    mock.mockImplementation(() => new Promise<Response>(() => {}));
    render(<ProjectsView />);
    expect(screen.getByRole("button", { name: /Release preparation/ })).toBeTruthy();
    expect(mock.mock.calls.some(([url]) => url === "/api/projects")).toBe(true);
  });

  it("keeps a typed name when another change reads the project again", async () => {
    const { mock } = api();
    render(<ProjectsView />);
    fireEvent.change(await screen.findByLabelText("Rename project"), { target: { value: "Release pre" } });
    await screen.findByRole("option", { name: "brief.md" });
    fireEvent.change(screen.getByLabelText("Choose file to add"), { target: { value: "f1" } });
    mock.mockClear();
    fireEvent.click(screen.getAllByRole("button", { name: "Add" })[0]!);
    await waitFor(() => expect(mock.mock.calls.some(([url]) => url === "/api/projects/p1")).toBe(true));
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Rename" }).disabled).toBe(false));
    expect(screen.getByLabelText<HTMLInputElement>("Rename project").value).toBe("Release pre");
  });

  it("keeps a linked project and says what is wrong when its read fails for a short time", async () => {
    window.history.replaceState(null, "", "/projects/?project=p9");
    const { mock } = api();
    const answerNow = mock.getMockImplementation()!;
    mock.mockImplementation(async (input, init) => String(input) === "/api/projects/p9"
      ? Response.json({ error: "Try again soon." }, { status: 503 })
      : answerNow(input, init));
    render(<ProjectsView />);
    // The client reads one more time after a second.
    expect(await screen.findByText("Try again soon.", {}, { timeout: 4000 })).toBeTruthy();
    expect(new URLSearchParams(window.location.search).get("project")).toBe("p9");
  });
});
