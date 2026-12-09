// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectModelDialog } from "./ConnectModelDialog";

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ org: "self-hosted", defaultProviderId: null, providers: [] })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ConnectModelDialog", () => {
  it("opens on the provider list and closes by itself once a model is ready", async () => {
    const onOpenChange = vi.fn();
    const view = render(<ConnectModelDialog open ready={false} onOpenChange={onOpenChange} onProviderStateChanged={vi.fn()} />);
    expect(await screen.findByRole("dialog", { name: "Connect a model" })).toBeTruthy();
    expect(onOpenChange).not.toHaveBeenCalled();
    view.rerender(<ConnectModelDialog open ready onOpenChange={onOpenChange} onProviderStateChanged={vi.fn()} />);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
