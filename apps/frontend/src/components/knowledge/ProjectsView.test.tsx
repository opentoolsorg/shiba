// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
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

function api(projects: Array<typeof project> = [project]) {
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
      const selectedProject = rows.find((item) => item.id === projectId);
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
});
