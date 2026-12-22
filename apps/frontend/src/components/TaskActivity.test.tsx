// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TaskActivity } from "./TaskActivity";

afterEach(() => {
  cleanup();
});

describe("TaskActivity", () => {
  it("shows only a derived created entry when the task has no activity", () => {
    render(
      <TaskActivity task={{ updatedAt: Date.now(), createdAt: Date.now() }} onComment={vi.fn()} />,
    );

    const items = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(items).toHaveLength(1);
    expect(items[0]?.textContent).toContain("You created this task");
    expect(items[0]?.textContent).toContain("just now");
  });

  it("renders changes and comments in time order with resolved actor names", () => {
    const now = Date.now();
    render(
      <TaskActivity
        currentActorId="me"
        actorNames={{ u2: "Asha Rao" }}
        onComment={vi.fn()}
        task={{
          updatedAt: now,
          activity: [
            {
              id: "c1",
              kind: "comment",
              actorId: "u2",
              at: now - 60_000,
              text: "Looks good\nship it",
            },
            {
              id: "s1",
              kind: "change",
              actorId: "me",
              at: now - 3_600_000,
              text: "changed status to running",
            },
            {
              id: "a0",
              kind: "created",
              actorId: "me",
              at: now - 7_200_000,
              text: "created this task",
            },
          ],
        }}
      />,
    );

    const items = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining("You created this task 2h ago"),
      expect.stringContaining("You changed status to running 1h ago"),
      expect.stringContaining("Asha Rao1m agoLooks good"),
    ]);
  });

  it("shows names, not fields and ids, for a stored change", () => {
    const change = (id: string, at: number, text: string) => ({ id, kind: "change" as const, actorId: "human:owner@example.test", at, text });
    render(
      <TaskActivity
        actorNames={{ "human:owner@example.test": "Olive", "agent:cag-1": "Shiba", task_1: "Launch" }}
        onComment={vi.fn()}
        task={{ updatedAt: 9, activity: [
          { ...change("0", 0, "Created the task"), kind: "created" },
          change("1", 1, "Changed ownerId to agent:cag-1"),
          change("2", 2, "Changed reviewerId to agent:cag-gone"),
          change("3", 3, "Cleared endDate"),
          change("4", 4, "Changed status to in-progress"),
          change("5", 5, "Changed parentId to task_1"),
          change("6", 6, "Changed blocked to true"),
          change("7", 7, "Moved the task"),
        ] }}
      />,
    );
    const lines = within(screen.getByRole("list")).getAllByRole("listitem").map((item) => item.textContent);
    expect(lines.join("\n")).not.toMatch(/ownerId|agent:|human:|task_1/);
    for (const [index, text] of ["Created the task", "changed the owner to Shiba", "changed the reviewer to an AI employee", "cleared the due date", "changed the status to in progress",
      "changed the parent task to Launch", "marked it as blocked", "Moved the task"].entries()) expect(lines[index]).toContain(`Olive ${text}`);
  });

  it("sends a trimmed comment on Enter and clears the composer", () => {
    const onComment = vi.fn();
    render(<TaskActivity task={{ updatedAt: Date.now() }} onComment={onComment} />);

    const box = screen.getByRole("textbox", { name: "Leave a comment" });
    fireEvent.change(box, { target: { value: "  Need the logs  " } });
    fireEvent.keyDown(box, { key: "Enter" });

    expect(onComment).toHaveBeenCalledWith("Need the logs");
    expect((box as HTMLTextAreaElement).value).toBe("");
  });

  it("does not send on Shift+Enter and keeps the button disabled while empty", () => {
    const onComment = vi.fn();
    render(<TaskActivity task={{ updatedAt: Date.now() }} onComment={onComment} />);

    const box = screen.getByRole("textbox", { name: "Leave a comment" });
    const button = screen.getByRole("button", { name: "Comment" });
    expect((button as HTMLButtonElement).disabled).toBe(true);

    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.change(box, { target: { value: "line one" } });
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    expect(onComment).not.toHaveBeenCalled();
    expect((button as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(button);
    expect(onComment).toHaveBeenCalledWith("line one");
  });

  it("ignores the Safari IME commit Enter (keyCode 229) and sends plain Enter", () => {
    const onComment = vi.fn();
    render(<TaskActivity task={{ updatedAt: Date.now() }} onComment={onComment} />);

    const box = screen.getByRole("textbox", { name: "Leave a comment" });
    fireEvent.change(box, { target: { value: "Looks good" } });
    fireEvent.keyDown(box, { key: "Enter", keyCode: 229 });
    expect(onComment).not.toHaveBeenCalled();

    fireEvent.keyDown(box, { key: "Enter", keyCode: 13 });
    expect(onComment).toHaveBeenCalledWith("Looks good");
  });
});
