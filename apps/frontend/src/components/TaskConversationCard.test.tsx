// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TaskConversationCard } from "./TaskConversationCard";

afterEach(cleanup);

const context = { workspaceId: "ws_a", employeeId: "cag-1", taskId: "task_1", title: "Draft launch notes", brief: "Task: Draft launch notes\n\nWrite the notes" };

describe("TaskConversationCard", () => {
  it("shows the brief and the task it came from, and says nothing runs", () => {
    render(<TaskConversationCard context={context} onDismiss={vi.fn()} />);
    expect(screen.getByRole("region", { name: "Task brief" }).textContent).toContain("Write the notes");
    expect(screen.getByText(/does not start a run or send a message/)).toBeDefined();
    expect(screen.queryByText(/opens a private chat/)).toBeNull();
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

  it("offers Start conversation only where the caller allows it, copying the brief first", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const { rerender } = render(<TaskConversationCard context={context} onDismiss={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Start conversation" })).toBeNull();
    const onStartConversation = vi.fn(async () => {});
    rerender(<TaskConversationCard context={context} onDismiss={vi.fn()} onStartConversation={onStartConversation} />);
    expect(screen.getByText(/opens a private chat/)).toBeDefined();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Start conversation" })); });
    expect(writeText).toHaveBeenCalledWith(context.brief);
    expect(onStartConversation).toHaveBeenCalledOnce();
  });

  it("shows why the conversation could not be opened", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn(async () => {}) }, configurable: true });
    render(<TaskConversationCard context={context} onDismiss={vi.fn()} onStartConversation={async () => { throw new Error("Chat is unavailable."); }} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Start conversation" })); });
    expect(screen.getByRole("alert").textContent).toBe("Chat is unavailable.");
  });
});
