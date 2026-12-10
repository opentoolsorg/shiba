// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TaskConversationCard } from "./TaskConversationCard";

afterEach(cleanup);

const context = { workspaceId: "ws_a", employeeId: "cag-1", taskId: "task_1", title: "Draft launch notes", brief: "Task: Draft launch notes\n\nWrite the notes" };

describe("TaskConversationCard", () => {
  it("shows the brief and the task it came from, and says nothing runs", () => {
    render(<TaskConversationCard context={context} onDismiss={vi.fn()} />);
    expect(screen.getByRole("region", { name: "Task brief" }).textContent).toContain("Write the notes");
    expect(screen.getByText(/starts no run and sends nothing/)).toBeDefined();
  });

  it("copies the brief and dismisses", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const onDismiss = vi.fn();
    render(<TaskConversationCard context={context} onDismiss={onDismiss} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy brief" }));
    expect(writeText).toHaveBeenCalledWith(context.brief);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});
