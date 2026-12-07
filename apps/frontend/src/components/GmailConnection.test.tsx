// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { GmailConnection } from "./GmailConnection";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("gives the connected Gmail test button a touch-sized minimum height", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    configured: true,
    pending: false,
    connection: { id: "gmail-1", email: "owner@example.test", createdAt: 1 },
    grants: [],
  })));
  render(<GmailConnection />);
  const button = await screen.findByRole("button", { name: "Test connection to Gmail" });
  expect(button.classList.contains("min-h-11")).toBe(true);
});
