// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, test } from "vitest";
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "./Dialog";

function Example() {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger>Open settings</DialogTrigger>
      <DialogBackdrop />
      <DialogContent>
        <DialogTitle>Settings</DialogTitle>
        <DialogDescription>Change notification preferences.</DialogDescription>
        <input aria-label="Name" />
        <DialogClose>Done</DialogClose>
      </DialogContent>
    </Dialog>
  );
}

afterEach(cleanup);

test("dialog traps focus, closes on Escape, and returns focus", async () => {
  render(<Example />);
  const trigger = screen.getByRole("button", { name: "Open settings" });
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = await screen.findByRole("dialog", { name: "Settings" });
  expect(dialog).toBeInTheDocument();
  await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
  for (let index = 0; index < 4; index += 1) {
    fireEvent.keyDown(document.activeElement ?? dialog, { key: "Tab" });
    expect(dialog.contains(document.activeElement)).toBe(true);
  }
  fireEvent.keyDown(document.activeElement ?? dialog, { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});
