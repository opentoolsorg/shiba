// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BotRuntimeChat } from "./BotRuntimeChat";

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path.includes("/runtime/state")) return Response.json({ conversationId: "thread-1", messages: [], memories: [], executions: [] });
    return new Response(null, { status: 503 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("BotRuntimeChat during first run", () => {
  it("shows the caller's guide above the composer and hides the generic starters", async () => {
    render(<BotRuntimeChat agentId="cag-1" conversationId="thread-1" variant="main" starters={[]} beforeComposer={<p>First-run guide</p>} />);
    expect(await screen.findByText("First-run guide")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Conversation starters" })).toBeNull();
  });

  it("reports the sent message to the caller", async () => {
    const onSent = vi.fn();
    render(<BotRuntimeChat agentId="cag-1" conversationId="thread-1" variant="main" draft="Draft a brief" onDraftChange={vi.fn()} onSent={onSent} />);
    fireEvent.click(await screen.findByRole("button", { name: "Send runtime message" }));
    expect(onSent).toHaveBeenCalledWith("Draft a brief");
  });
});

describe("BotRuntimeChat without a model", () => {
  it("says why sending is blocked and never calls send", async () => {
    const { ComposerModelGateProvider } = await import("../ComposerModelGate");
    const onSent = vi.fn();
    const onConnect = vi.fn();
    render(
      <ComposerModelGateProvider value={{ blocked: true, onConnect }}>
        <BotRuntimeChat agentId="cag-1" conversationId="thread-1" variant="main" draft="First task" onDraftChange={vi.fn()} onSent={onSent} />
      </ComposerModelGateProvider>,
    );
    expect(await screen.findByText("Connect a model to send messages.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Send runtime message" }));
    expect(onSent).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Connect a model" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Connect a model" }));
    expect(onConnect).toHaveBeenCalled();
  });

  it("sends normally once a model is connected", async () => {
    const { ComposerModelGateProvider } = await import("../ComposerModelGate");
    const onSent = vi.fn();
    render(
      <ComposerModelGateProvider value={{ blocked: false }}>
        <BotRuntimeChat agentId="cag-1" conversationId="thread-1" variant="main" draft="First task" onDraftChange={vi.fn()} onSent={onSent} />
      </ComposerModelGateProvider>,
    );
    expect(await screen.findByRole("button", { name: "Send runtime message" })).toBeTruthy();
    expect(screen.queryByText("Connect a model to send messages.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Send runtime message" }));
    expect(onSent).toHaveBeenCalledWith("First task");
  });
});
