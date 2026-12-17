// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkQuickAdd } from "./WorkQuickAdd";

afterEach(() => {
  cleanup();
});

const getInput = () => screen.getByRole("textbox", { name: "Describe a task" }) as HTMLTextAreaElement;

describe("WorkQuickAdd", () => {
  it("renders the bottom composer with the task placeholder", () => {
    render(<WorkQuickAdd onSubmit={vi.fn()} />);
    const input = getInput();
    expect(input.getAttribute("placeholder")).toBe("Describe a task");
    expect(input.tagName).toBe("TEXTAREA");
    expect(input.closest("form")?.className).toContain("rounded-2xl");
    expect((screen.getByRole("button", { name: "Add task" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("uses the first line as the title, remaining lines as the objective, then clears and keeps focus", () => {
    const onSubmit = vi.fn();
    render(<WorkQuickAdd onSubmit={onSubmit} />);

    const input = getInput();
    input.focus();
    fireEvent.change(input, { target: { value: "  Fix header alignment  \nFirst step\n\nLast step" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onSubmit).toHaveBeenCalledWith("Fix header alignment", {
      status: "todo",
      priority: "medium",
      objective: "First step\n\nLast step",
    });
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
  });

  it("keeps Shift+Enter as a newline and submits a later plain Enter", () => {
    const onSubmit = vi.fn();
    render(<WorkQuickAdd onSubmit={onSubmit} />);
    const input = getInput();
    fireEvent.change(input, { target: { value: "Title" } });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "Title\nDetails" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith("Title", expect.objectContaining({ objective: "Details" }));
  });

  it("ignores Enter when the input is empty or whitespace-only", () => {
    const onSubmit = vi.fn();
    render(<WorkQuickAdd onSubmit={onSubmit} />);
    const input = getInput();
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(input.value).toBe("   ");
  });

  it("ignores the Safari IME commit Enter and submits plain Enter", () => {
    const onSubmit = vi.fn();
    render(<WorkQuickAdd onSubmit={onSubmit} />);
    const input = getInput();
    fireEvent.change(input, { target: { value: "Fix header alignment" } });
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(input.value).toBe("Fix header alignment");

    fireEvent.keyDown(input, { key: "Enter", keyCode: 13 });
    expect(onSubmit).toHaveBeenCalledWith("Fix header alignment", { status: "todo", priority: "medium" });
  });

  it("blurs on Escape and keeps the draft without submitting", () => {
    const onSubmit = vi.fn();
    render(<WorkQuickAdd onSubmit={onSubmit} />);
    const input = getInput();
    input.focus();
    fireEvent.change(input, { target: { value: "Draft task" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(input);
    expect(input.value).toBe("Draft task");
  });

  it("disables the input when disabled is true and ignores Enter", () => {
    const onSubmit = vi.fn();
    render(<WorkQuickAdd onSubmit={onSubmit} disabled />);
    const input = getInput();
    expect(input.disabled).toBe(true);
    fireEvent.change(input, { target: { value: "Should not submit" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("accepts custom placeholder and aria-label", () => {
    render(<WorkQuickAdd onSubmit={vi.fn()} placeholder="Custom placeholder" aria-label="Custom task input" />);
    const input = screen.getByRole("textbox", { name: "Custom task input" });
    expect(input.getAttribute("placeholder")).toBe("Custom placeholder");
  });

  it("clears optimistic text while creation is pending and an empty follow-up Enter does not duplicate it", async () => {
    let finish!: (ok: boolean) => void;
    const onSubmit = vi.fn(() => new Promise<boolean>((resolve) => { finish = resolve; }));
    render(<WorkQuickAdd onSubmit={onSubmit} />);
    const input = getInput();
    input.focus();
    fireEvent.change(input, { target: { value: "Ship it" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onSubmit).toHaveBeenCalledOnce();
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);

    await act(async () => finish(true));
    expect(screen.getByRole("alert").textContent).toBe("Describe the task first.");
    expect(input.value).toBe("");
  });

  it("keeps a rejected submission as an independent retry card and removes it after a successful retry", async () => {
    const onSubmit = vi.fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(true);
    render(<WorkQuickAdd onSubmit={onSubmit} />);
    const input = getInput();
    fireEvent.change(input, { target: { value: "Draft" } });
    fireEvent.submit(input.closest("form")!);

    const failure = (await screen.findByRole("alert")).closest("div")!;
    expect(failure.textContent).toContain("Couldn’t add “Draft”. Retry with your saved draft and settings.");
    expect(input.value).toBe("");

    fireEvent.click(screen.getByRole("button", { name: "Retry Draft" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(onSubmit).toHaveBeenCalledTimes(2);
    expect(onSubmit).toHaveBeenLastCalledWith("Draft", { status: "todo", priority: "medium" });
  });

  it("keeps multiple failed submissions independent", async () => {
    const onSubmit = vi.fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    render(<WorkQuickAdd onSubmit={onSubmit} />);
    const input = getInput();
    for (const title of ["Failed A", "Failed B"]) {
      fireEvent.change(input, { target: { value: title } });
      fireEvent.keyDown(input, { key: "Enter" });
      await screen.findByText(new RegExp(title));
    }
    expect(screen.getAllByRole("alert")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Retry Failed B" }));
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(1));
    expect(screen.getByRole("alert").textContent).toContain("Failed A");
  });

  it("closes the assignee picker after selection and toggles a repeated selection off", () => {
    render(<WorkQuickAdd onSubmit={vi.fn()} fields={{ owners: [{ id: "agent:coder", name: "Coder" }], tasks: [] }} />);
    fireEvent.click(screen.getByRole("button", { name: "Assignee" }));
    fireEvent.click(screen.getByRole("button", { name: "Coder" }));
    expect(screen.queryByLabelText("Search assignees")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Coder" }));
    expect(screen.getByLabelText("Search assignees")).toBeTruthy();
    const coderChoices = screen.getAllByRole("button", { name: "Coder" });
    fireEvent.click(coderChoices[coderChoices.length - 1]!);
    expect(screen.queryByLabelText("Search assignees")).toBeNull();
    expect(screen.getByRole("button", { name: "Assignee" })).toBeTruthy();
  });

  it("keeps Enter inside picker searches from submitting the composer", () => {
    const onSubmit = vi.fn();
    render(<WorkQuickAdd onSubmit={onSubmit} fields={{ owners: [{ id: "human:u1", name: "Prince" }], tasks: [{ id: "task_a", title: "Write spec" }] }} />);
    fireEvent.change(getInput(), { target: { value: "Draft with details" } });

    fireEvent.click(screen.getByRole("button", { name: "Assignee" }));
    expect(fireEvent.keyDown(screen.getByLabelText("Search assignees"), { key: "Enter" })).toBe(false);
    fireEvent.keyDown(document, { key: "Escape" });

    fireEvent.click(screen.getByRole("button", { name: "Depends on" }));
    expect(fireEvent.keyDown(screen.getByLabelText("Search dependencies"), { key: "Enter" })).toBe(false);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(getInput().value).toBe("Draft with details");
  });

  it("excludes optimistic pending tasks from dependency choices", () => {
    render(<WorkQuickAdd onSubmit={vi.fn()} fields={{ owners: [], tasks: [
      { id: "pending-1", title: "Still saving" },
      { id: "task_a", title: "Write spec" },
    ] }} />);
    fireEvent.click(screen.getByRole("button", { name: "Depends on" }));
    expect(screen.queryByRole("button", { name: /Still saving/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Write spec/ })).toBeTruthy();
  });

  it("sends composer assignee, reviewer, schedule, dependency, context, status and priority fields", () => {
    const onSubmit = vi.fn();
    const fields = {
      owners: [{ id: "agent:coder", name: "Coder" }],
      reviewers: [{ id: "human:user-1", name: "Reviewer" }],
      tasks: [{ id: "task_a", title: "Write spec" }],
    };
    render(<WorkQuickAdd onSubmit={onSubmit} fields={fields} />);

    fireEvent.click(screen.getByRole("button", { name: "Assignee" }));
    fireEvent.click(screen.getByRole("button", { name: "Coder" }));
    fireEvent.click(screen.getByRole("button", { name: "Schedule" }));
    fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "2026-12-01" } });
    fireEvent.change(screen.getByLabelText("Due date"), { target: { value: "2026-12-03" } });
    fireEvent.click(screen.getByRole("button", { name: "Depends on" }));
    fireEvent.click(screen.getByRole("button", { name: /Write spec/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add context" }));
    fireEvent.change(screen.getByLabelText("Find a file, note, chat or paste a link"), { target: { value: "https://example.com/plan" } });
    fireEvent.click(screen.getByRole("button", { name: /Add link example\.com\/plan/ }));
    fireEvent.click(screen.getByRole("button", { name: "Task settings" }));
    fireEvent.click(screen.getByRole("button", { name: "Backlog" }));
    fireEvent.click(screen.getByRole("button", { name: "high" }));
    fireEvent.change(screen.getByLabelText("Reviewer"), { target: { value: "human:user-1" } });

    fireEvent.change(getInput(), { target: { value: "Ship it\nWith the approved copy" } });
    fireEvent.keyDown(getInput(), { key: "Enter" });

    expect(onSubmit).toHaveBeenCalledWith("Ship it", {
      status: "backlog",
      priority: "high",
      ownerId: "agent:coder",
      reviewerId: "human:user-1",
      startDate: "2026-12-01",
      endDate: "2026-12-03",
      waitingOn: ["task_a"],
      context: ["link:https://example.com/plan"],
      objective: "With the approved copy",
    });
  });

  it("submits the title alone with default status and priority when no detail is filled in", () => {
    const onSubmit = vi.fn();
    render(<WorkQuickAdd onSubmit={onSubmit} fields={{ owners: [], tasks: [] }} />);
    fireEvent.change(getInput(), { target: { value: "Just a title" } });
    fireEvent.keyDown(getInput(), { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith("Just a title", { status: "todo", priority: "medium" });
  });

  it("validates date order and title length without clearing the draft", () => {
    const onSubmit = vi.fn();
    render(<WorkQuickAdd onSubmit={onSubmit} fields={{ owners: [], tasks: [] }} />);
    fireEvent.click(screen.getByRole("button", { name: "Schedule" }));
    fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "2026-12-04" } });
    fireEvent.change(screen.getByLabelText("Due date"), { target: { value: "2026-12-03" } });
    fireEvent.change(getInput(), { target: { value: "Bad dates" } });
    fireEvent.keyDown(getInput(), { key: "Enter" });
    expect(screen.getByRole("alert").textContent).toBe("Start date must be on or before the end date.");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(getInput().value).toBe("Bad dates");

    fireEvent.change(screen.getByLabelText("Due date"), { target: { value: "2026-12-05" } });
    fireEvent.change(getInput(), { target: { value: "x".repeat(201) } });
    fireEvent.keyDown(getInput(), { key: "Enter" });
    expect(screen.getByRole("alert").textContent).toBe("Keep the first line under 200 characters.");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("lets an added context reference be removed before submit", () => {
    render(<WorkQuickAdd onSubmit={vi.fn()} fields={{ owners: [], tasks: [] }} />);
    fireEvent.click(screen.getByRole("button", { name: "Add context" }));
    fireEvent.change(screen.getByLabelText("Find a file, note, chat or paste a link"), { target: { value: "plan" } });
    fireEvent.click(screen.getByRole("button", { name: "Add note “plan”" }));
    expect(screen.getByRole("button", { name: "Remove plan" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove plan" }));
    expect(screen.queryByRole("button", { name: "Remove plan" })).toBeNull();
  });

  it("searches workspace knowledge and chats for context references", async () => {
    const onSubmit = vi.fn();
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({
      chats: [{ roomId: "room_1", title: "Launch room" }],
      knowledge: [{ sourceKind: "note", sourceId: "note_1", sourceName: "Launch note" }],
    }));
    vi.stubGlobal("fetch", fetchMock);
    vi.useFakeTimers();
    try {
      render(<WorkQuickAdd workspaceId="ws_1" onSubmit={onSubmit} fields={{ owners: [], tasks: [] }} />);
      fireEvent.click(screen.getByRole("button", { name: "Add context" }));
      fireEvent.change(screen.getByLabelText("Find a file, note, chat or paste a link"), { target: { value: "launch" } });
      await act(async () => { vi.advanceTimersByTime(250); });
      await act(async () => {});
      expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/api/search?");
      expect(String(fetchMock.mock.calls[0]?.[0])).toContain("types=chats%2Cknowledge");
      expect((fetchMock.mock.calls[0]?.[1] as RequestInit).headers).toEqual({ "X-Shiba-Workspace": "ws_1" });
      fireEvent.click(screen.getByRole("button", { name: /Launch room/ }));
      expect(screen.getByRole("button", { name: "Remove Launch room" })).toBeTruthy();
      fireEvent.change(getInput(), { target: { value: "Use the launch context" } });
      fireEvent.keyDown(getInput(), { key: "Enter" });
      expect(onSubmit).toHaveBeenCalledWith("Use the launch context", expect.objectContaining({ context: ["chat:Launch room"] }));
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});
