// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryControls } from "./MemoryControls";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("MemoryControls", () => {
  it("offers JSON and Markdown downloads of the caller's own memory", () => {
    render(<MemoryControls />);
    expect(screen.getByRole("link", { name: "Export as JSON" }).getAttribute("href")).toBe("/api/memory/export?format=json");
    expect(screen.getByRole("link", { name: "Export as Markdown" }).getAttribute("href")).toBe("/api/memory/export?format=markdown");
  });

  it("wipes only after the exact phrase is typed", async () => {
    const fetcher = vi.fn(async () => Response.json({ deletedFacts: 3, deletedSessions: 1, complete: true }));
    vi.stubGlobal("fetch", fetcher);
    render(<MemoryControls />);
    const button = screen.getByRole("button", { name: "Wipe memory" }) as HTMLButtonElement;
    const input = screen.getByLabelText(/Wipe memory\. This permanently deletes/);
    fireEvent.change(input, { target: { value: "wipe memory" } });
    expect(button.disabled).toBe(true);
    fireEvent.change(input, { target: { value: "wipe my memory" } });
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    await screen.findByText("Deleted 3 facts and 1 session summaries.");
    expect(fetcher).toHaveBeenCalledWith("/api/memory/wipe", expect.objectContaining({ method: "POST", body: JSON.stringify({ confirm: "wipe my memory" }) }));
  });
});
