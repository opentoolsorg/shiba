// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FilesView } from "./FilesView";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("FilesView archived view", () => {
  it("lists archived files only, without folders or a folder count", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const url = new URL(input, "http://localhost");
      if (url.pathname === "/api/files/folders") return Response.json({ folders: [{ id: "folder-1", name: "Documents", parent_id: null }] });
      if (url.pathname === "/api/files") return Response.json({ files: [] });
      return Response.json({ error: "unexpected" }, { status: 404 });
    }));
    render(<FilesView />);
    await screen.findByRole("button", { name: "Open folder Documents" });
    expect(screen.getByText("1 item")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Archived" }));

    await screen.findByText("No archived files");
    expect(screen.queryByRole("button", { name: "Open folder Documents" })).toBeNull();
    expect(screen.getByText("0 items")).toBeTruthy();
  });
});
