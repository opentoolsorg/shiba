// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommandMenu } from "./command-menu";

afterEach(cleanup);

describe("CommandMenu modal", () => {
  it("opens a modal with focus and restores its trigger after dismissal", async () => {
    const trigger = document.createElement("button");
    document.body.append(trigger);
    trigger.focus();
    const onClose = vi.fn();
    const { rerender } = render(<CommandMenu open onClose={onClose} commands={[]} />);
    screen.getByRole("dialog", { name: "Command menu" });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("combobox")));
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
    rerender(<CommandMenu open={false} onClose={onClose} commands={[]} />);
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    trigger.remove();
  });

  it("provides an explicit close action", () => {
    const onClose = vi.fn();
    render(<CommandMenu open onClose={onClose} commands={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Close command menu" }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});
