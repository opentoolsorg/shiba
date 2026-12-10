// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { ConfirmHost, confirmAction } from "./ConfirmDialog";

afterEach(cleanup);

test("confirm dialog wraps long unbroken titles instead of clipping them", async () => {
  render(<ConfirmHost />);
  const email = "avery.long.unbroken.email.address.for.a.teammate@subdomain.example.com";
  void confirmAction({ title: `Remove ${email} from the team workspace?` });
  const dialog = await screen.findByRole("alertdialog");
  const title = dialog.querySelector("[class*=wrap-break-word]");
  expect(title?.textContent).toBe(`Remove ${email} from the team workspace?`);
});
