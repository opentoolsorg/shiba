// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatMessageComposer } from "./ChatMessageComposer";

afterEach(cleanup);

describe("ChatMessageComposer without a connected model", () => {
  it("replaces Send with Connect a model to send, and Enter does not send", () => {
    const onSubmit = vi.fn();
    const connectModel = vi.fn();
    render(<ChatMessageComposer value="Draft a brief" onChange={vi.fn()} onSubmit={onSubmit} onStop={vi.fn()} onRetry={vi.fn()} busy={false} streaming={false} failed={false} connectModel={connectModel} />);
    expect(screen.queryByRole("button", { name: "Send message" })).toBeNull();
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Message Shiba" }), { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Connect a model to send" }));
    expect(connectModel).toHaveBeenCalledOnce();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
