// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SaveRunSkill } from "./SaveRunSkill";

const draft = {
  runId: "run-1",
  name: "Recorded workflow: inspect account",
  instructions: "# Recorded workflow\n\n1. Open {{target_url}}.",
  actions: [{ index: 1, tool: "browser_open", summary: "Open {{target_url}}" }],
  parameters: [{ name: "target_url", description: "Replace before replay.", sensitive: false, actions: [1] }],
  redactedCount: 0,
  truncated: false,
  warnings: [],
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SaveRunSkill", () => {
  it("previews a compiled draft and confirms it into the library as a draft", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ ok: true, draft }))
      .mockResolvedValueOnce(Response.json({ ok: true, skill: { id: "skill-1", status: "draft" }, draft }, { status: 201 }));
    vi.stubGlobal("fetch", fetcher);
    render(<SaveRunSkill runId="run-1" status="completed" sessionId="session one" />);

    fireEvent.click(screen.getByRole("button", { name: "Save as skill" }));
    const dialog = await screen.findByRole("dialog", { name: "Save run as skill" });
    expect(dialog.textContent).toContain("Open {{target_url}}");
    expect(dialog.textContent).toContain("Drafts require human review and activation");
    expect(String(fetcher.mock.calls[0]?.[0])).toBe("/api/runs/run-1/skill-draft?session=session+one");
    expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toEqual({});

    fireEvent.change(screen.getByLabelText("Skill name"), { target: { value: "Account workflow" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft to library" }));
    await screen.findByText(/Saved as a draft/);
    expect(JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body))).toMatchObject({
      save: true,
      name: "Account workflow",
      instructions: draft.instructions,
    });
  });

  it("is unavailable before completion", () => {
    render(<SaveRunSkill runId="run-1" status="running" />);
    expect(screen.queryByRole("button", { name: "Save as skill" })).toBeNull();
  });

  it("shows compile failure without saving anything", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ ok: false, error: "run_not_completed" }, { status: 409 }));
    vi.stubGlobal("fetch", fetcher);
    render(<SaveRunSkill runId="run-1" status="completed" />);
    fireEvent.click(screen.getByRole("button", { name: "Save as skill" }));
    await screen.findByRole("alert");
    expect(screen.getByText(/run_not_completed/)).toBeTruthy();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("does not issue a duplicate save after the draft is saved", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ ok: true, draft }))
      .mockResolvedValueOnce(Response.json({ ok: true, skill: { id: "skill-1", status: "draft" }, draft }, { status: 201 }));
    vi.stubGlobal("fetch", fetcher);
    render(<SaveRunSkill runId="run-1" status="completed" />);
    fireEvent.click(screen.getByRole("button", { name: "Save as skill" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save draft to library" }));
    await screen.findByRole("button", { name: "Saved as draft" });
    expect((screen.getByRole("button", { name: "Saved as draft" }) as HTMLButtonElement).disabled).toBe(true);
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  });
});
