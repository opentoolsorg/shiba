// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { AnalyticsView } from "./AnalyticsView";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("treats a usage response without days as no usage instead of crashing", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ generatedAt: 1000, timezone: "UTC" })));
  render(<AnalyticsView runs={[]} sessionId="test" sessionApiAvailable />);
  expect(await screen.findByText("No token usage reported yet")).toBeTruthy();
});
