// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatMessageComposer } from "./ChatMessageComposer";
import {
  CONNECT_MODEL_NOTICE,
  ComposerModelGateProvider,
  isModelConnectionFailure,
} from "./ComposerModelGate";

afterEach(cleanup);

function blocked(children: ReactNode, onConnect = vi.fn()) {
  return <ComposerModelGateProvider value={{ blocked: true, onConnect }}>{children}</ComposerModelGateProvider>;
}

describe("chat composer model gate", () => {
  it("keeps the draft editable but blocks Send, with the reason tied to the button", () => {
    const onSubmit = vi.fn((event: React.FormEvent<HTMLFormElement>) => event.preventDefault());
    const onChange = vi.fn();
    const onConnect = vi.fn();
    render(
      blocked(
        <ChatMessageComposer value="Plan the launch" onChange={onChange} onSubmit={onSubmit} onStop={vi.fn()} onRetry={vi.fn()} busy={false} streaming={false} failed={false} />,
        onConnect,
      ),
    );
    const notice = screen.getByText(CONNECT_MODEL_NOTICE);
    expect(notice.getAttribute("role")).toBe("status");
    const send = screen.getByRole("button", { name: "Send message" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    expect(send.getAttribute("aria-describedby")).toBe(notice.id);

    const textbox = screen.getByRole("textbox", { name: "Message Shiba" }) as HTMLTextAreaElement;
    expect(textbox.disabled).toBe(false);
    fireEvent.change(textbox, { target: { value: "Plan the launch today" } });
    expect(onChange).toHaveBeenCalledWith("Plan the launch today");
    fireEvent.keyDown(textbox, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Connect a model" }));
    expect(onConnect).toHaveBeenCalledOnce();
  });

  it("shows no notice and leaves Send alone when no gate is provided", () => {
    render(<ChatMessageComposer value="Plan the launch" onChange={vi.fn()} onSubmit={vi.fn()} onStop={vi.fn()} onRetry={vi.fn()} busy={false} streaming={false} failed={false} />);
    expect(screen.queryByText(CONNECT_MODEL_NOTICE)).toBeNull();
    expect(screen.queryByRole("button", { name: "Connect a model" })).toBeNull();
    const send = screen.getByRole("button", { name: "Send message" }) as HTMLButtonElement;
    expect(send.disabled).toBe(false);
    expect(send.hasAttribute("aria-describedby")).toBe(false);
  });

  it("classifies model and connection failures, not unrelated ones", () => {
    expect(isModelConnectionFailure("still connecting to the orchestrator")).toBe(true);
    expect(isModelConnectionFailure("Connect this provider in Settings → Providers before starting this task.")).toBe(true);
    expect(isModelConnectionFailure("Runtime messages must be 8,000 characters or fewer.")).toBe(false);
  });
});
