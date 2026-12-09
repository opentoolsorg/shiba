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

  it("replaces Send with Connect a model to send, and Enter does not send", async () => {
    const connectModel = vi.fn();
    const onSent = vi.fn();
    render(<BotRuntimeChat agentId="cag-1" conversationId="thread-1" variant="main" draft="Draft a brief" onDraftChange={vi.fn()} onSent={onSent} connectModel={connectModel} />);
    expect(screen.queryByRole("button", { name: "Send runtime message" })).toBeNull();
    fireEvent.keyDown(screen.getByLabelText("Runtime message"), { key: "Enter" });
    fireEvent.click(await screen.findByRole("button", { name: "Connect a model to send" }));
    expect(connectModel).toHaveBeenCalledOnce();
    expect(onSent).not.toHaveBeenCalled();
  });
});
