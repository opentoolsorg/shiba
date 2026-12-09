// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BotRuntimeChat } from "./bot/BotRuntimeChat";
import { ChatMessageComposer } from "./ChatMessageComposer";
import {
  CONNECT_MODEL_NOTICE,
  ComposerModelGateProvider,
  isModelConnectionFailure,
  MODEL_SEND_FAILED_MESSAGE,
} from "./ComposerModelGate";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function blocked(children: ReactNode, onConnect = vi.fn()) {
  return <ComposerModelGateProvider value={{ blocked: true, onConnect }}>{children}</ComposerModelGateProvider>;
}

function stubRuntime(stream?: () => Response) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.includes("/runtime/state")) return Response.json({ conversationId: "thread-1", messages: [], memories: [], executions: [] });
      if (stream && path.includes("/runtime/chat/stream")) return stream();
      throw new Error(`unexpected fetch ${path}`);
    }),
  );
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

  it("blocks the employee runtime Send while starters still fill the draft", async () => {
    stubRuntime();
    render(blocked(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" />));
    const starter = await screen.findByRole("button", { name: "Explain what this employee can help with" });
    fireEvent.click(starter);
    expect((screen.getByLabelText("Runtime message") as HTMLTextAreaElement).value).toBe("Explain what this employee can help with");
    const send = screen.getByRole("button", { name: "Send runtime message" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    const reason = screen.getByText(CONNECT_MODEL_NOTICE);
    expect(reason.getAttribute("role")).toBe("status");
    expect(send.getAttribute("aria-describedby")).toBe(reason.id);
    expect(screen.getByRole("button", { name: "Connect a model" })).toBeTruthy();
  });

  it("replaces a model failure on send with the plain message and gives the text back", async () => {
    stubRuntime(() => Response.json({ error: "No model provider is connected." }, { status: 503 }));
    render(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" />);
    const draft = (await screen.findByLabelText("Runtime message")) as HTMLTextAreaElement;
    fireEvent.change(draft, { target: { value: "Draft the plan" } });
    fireEvent.click(screen.getByRole("button", { name: "Send runtime message" }));
    expect((await screen.findByRole("alert")).textContent).toBe(MODEL_SEND_FAILED_MESSAGE);
    expect((screen.getByLabelText("Runtime message") as HTMLTextAreaElement).value).toBe("Draft the plan");
  });

  it("classifies model and connection failures, not unrelated ones", () => {
    expect(isModelConnectionFailure("still connecting to the orchestrator")).toBe(true);
    expect(isModelConnectionFailure("Connect this provider in Settings → Providers before starting this task.")).toBe(true);
    expect(isModelConnectionFailure("Runtime messages must be 8,000 characters or fewer.")).toBe(false);
  });
});
