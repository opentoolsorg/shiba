// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, test } from "vitest";
import { AlertDialog, AlertDialogBackdrop, AlertDialogClose, AlertDialogContent, AlertDialogDescription, AlertDialogTitle, AlertDialogTrigger, Dialog, DialogBackdrop, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "./Dialog";

function ExternalOpenExample() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>External opener</button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogBackdrop />
        <DialogContent>
          <DialogTitle>External settings</DialogTitle>
          <DialogDescription>Controlled from outside.</DialogDescription>
          <DialogClose>Done</DialogClose>
        </DialogContent>
      </Dialog>
    </>
  );
}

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
  expect(dialog).toBeTruthy();
  await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
  for (let index = 0; index < 4; index += 1) {
    fireEvent.keyDown(document.activeElement ?? dialog, { key: "Tab" });
    expect(dialog.contains(document.activeElement)).toBe(true);
  }
  fireEvent.keyDown(document.activeElement ?? dialog, { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull();
  expect(document.activeElement).toBe(trigger);
});


test("controlled dialog returns focus without an in-tree trigger", async () => {
  render(<ExternalOpenExample />);
  const trigger = screen.getByRole("button", { name: "External opener" });
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = await screen.findByRole("dialog", { name: "External settings" });
  fireEvent.keyDown(document.activeElement ?? dialog, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "External settings" })).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});

test("alert dialog wrapper exposes the destructive confirmation parts", async () => {
  render(
    <AlertDialog>
      <AlertDialogTrigger>Delete item</AlertDialogTrigger>
      <AlertDialogBackdrop />
      <AlertDialogContent>
        <AlertDialogTitle>Delete item?</AlertDialogTitle>
        <AlertDialogDescription>This cannot be undone.</AlertDialogDescription>
        <AlertDialogClose>Cancel</AlertDialogClose>
      </AlertDialogContent>
    </AlertDialog>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Delete item" }));
  expect(await screen.findByRole("alertdialog", { name: "Delete item?" })).toBeTruthy();
});
