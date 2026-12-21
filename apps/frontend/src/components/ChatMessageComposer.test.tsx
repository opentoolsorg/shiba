// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatMessageComposer } from "./ChatMessageComposer";

afterEach(cleanup);

describe("ChatMessageComposer", () => {
  it("opts into one running computer for one submission, never carrying consent to another run", () => {
    const onSubmit = vi.fn((event: React.FormEvent<HTMLFormElement>) => event.preventDefault());
    const props = { value: "Inspect the screen", onChange: vi.fn(), onSubmit, onStop: vi.fn(), onRetry: vi.fn(), busy: false, streaming: false, failed: false };
    const view = render(<ChatMessageComposer {...props} computerRunId="first" />);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(onSubmit).toHaveBeenLastCalledWith(expect.anything(), { computerRunId: "first" });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(onSubmit).toHaveBeenLastCalledWith(expect.anything());
    fireEvent.click(screen.getByRole("checkbox"));
    view.rerender(<ChatMessageComposer {...props} computerRunId="second" />);
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
    view.rerender(<ChatMessageComposer {...props} />);
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("keeps send disabled for an empty prompt and submits an ordinary question", () => {
    const onSubmit = vi.fn((event: React.FormEvent<HTMLFormElement>) => event.preventDefault());
    const onChange = vi.fn();
    const props = { onChange, onSubmit, onStop: vi.fn(), onRetry: vi.fn(), busy: false, streaming: false, failed: false };
    const { rerender } = render(<ChatMessageComposer value="" {...props} />);
    expect((screen.getByRole("button", { name: "Send message" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Message Shiba" }), { target: { value: "What should we explore?" } });
    expect(onChange).toHaveBeenCalledWith("What should we explore?");
    expect(onSubmit).not.toHaveBeenCalled();
    rerender(<ChatMessageComposer value="What should we explore?" {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("submits on Enter and allows newline on Shift+Enter", () => {
    const onSubmit = vi.fn((event: React.FormEvent<HTMLFormElement>) => event.preventDefault());
    const props = { onChange: vi.fn(), onSubmit, onStop: vi.fn(), onRetry: vi.fn(), busy: false, streaming: false, failed: false };
    render(<ChatMessageComposer value="Explore codebase" {...props} />);
    const textbox = screen.getByRole("textbox", { name: "Message Shiba" });
    fireEvent.keyDown(textbox, { key: "Enter", shiftKey: true });
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.keyDown(textbox, { key: "Enter", shiftKey: false });
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("hands the existing draft to Work review without sending, changing or approving it", () => {
    const onPrepareWork = vi.fn();
    const onSubmit = vi.fn();
    const onChange = vi.fn();
    const props = { onChange, onSubmit, onStop: vi.fn(), onRetry: vi.fn(), onPrepareWork, busy: false, streaming: false, failed: false };
    const view = render(<ChatMessageComposer value="Review the release plan" {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Turn into task" }));
    expect(onPrepareWork).toHaveBeenCalledOnce();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Review the release plan");
    expect(screen.getByRole("button", { name: "Turn into task" }).title).toContain("Execution requires human approval");
    for (const state of [{ value: "" }, { value: "Draft", busy: true }]) {
      view.rerender(<ChatMessageComposer {...props} {...state} />);
      expect((screen.getByRole("button", { name: "Turn into task" }) as HTMLButtonElement).disabled).toBe(true);
    }
    view.rerender(<ChatMessageComposer {...props} value="Draft" streaming={true} />);
    expect((screen.getByRole("button", { name: "Turn into task" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("does not submit while an IME is composing Enter", () => {
    const onSubmit = vi.fn();
    render(<ChatMessageComposer value="Draft" onChange={vi.fn()} onSubmit={onSubmit} onStop={vi.fn()} onRetry={vi.fn()} busy={false} streaming={false} failed={false} />);
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter", isComposing: true });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("does not submit on the Safari IME commit Enter (keyCode 229) but still submits plain Enter", () => {
    const onSubmit = vi.fn((event: React.FormEvent<HTMLFormElement>) => event.preventDefault());
    render(<ChatMessageComposer value="Draft" onChange={vi.fn()} onSubmit={onSubmit} onStop={vi.fn()} onRetry={vi.fn()} busy={false} streaming={false} failed={false} />);
    const textbox = screen.getByRole("textbox");
    fireEvent.keyDown(textbox, { key: "Enter", keyCode: 229 });
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.keyDown(textbox, { key: "Enter", keyCode: 13 });
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("offers a real stop action while the server response is streaming", () => {
    const onStop = vi.fn();
    render(<ChatMessageComposer value="Draft" onChange={vi.fn()} onSubmit={vi.fn()} onStop={onStop} onRetry={vi.fn()} busy={true} streaming={true} failed={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Stop response" }));
    expect(onStop).toHaveBeenCalledOnce();
    // The first status region is the model-gate notice, mounted empty so it can announce later.
    const statuses = screen.getAllByRole("status").map((region) => region.textContent);
    expect(statuses).toHaveLength(2);
    expect(statuses[0]).toBe("");
    expect(statuses[1]).toContain("Shiba is responding");
  });

  it("retries the existing failed turn without resubmitting its user message", () => {
    const onRetry = vi.fn();
    render(<ChatMessageComposer value="" onChange={vi.fn()} onSubmit={vi.fn()} onStop={vi.fn()} onRetry={onRetry} busy={false} streaming={false} failed={true} />);
    fireEvent.click(screen.getByRole("button", { name: "Retry response" }));
    expect(onRetry).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Send message" })).toBeTruthy();
  });

  it("renders the composer footnote and action buttons", () => {
    render(<ChatMessageComposer value="" onChange={vi.fn()} onSubmit={vi.fn()} onStop={vi.fn()} onRetry={vi.fn()} busy={false} streaming={false} failed={false} />);
    expect(screen.getByText("Shiba can make mistakes. Check important info.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add to message" })).toBeTruthy();
    // No mention menu was supplied, so there is no inert, focusable Mention button.
    expect(screen.queryByRole("button", { name: "Mention" })).toBeNull();
  });

  it("locks the textbox while busy outside streaming, when there is no queued-follow-up path", () => {
    render(<ChatMessageComposer value="Draft" onChange={vi.fn()} onSubmit={vi.fn()} onStop={vi.fn()} onRetry={vi.fn()} busy={true} streaming={false} failed={false} />);
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).disabled).toBe(true);
  });

  it("accepts files from the hidden picker and renders removable attachment chips", () => {
    const onAttachFiles = vi.fn();
    const onRemoveAttachment = vi.fn();
    const view = render(
      <ChatMessageComposer
        value="Read this brief"
        onChange={vi.fn()}
        onSubmit={vi.fn()}
        onStop={vi.fn()}
        onRetry={vi.fn()}
        busy={false}
        streaming={false}
        failed={false}
        onAttachFiles={onAttachFiles}
        attachments={[{ name: "brief.pdf", sha256: "abc123", size: 2048 }]}
        onRemoveAttachment={onRemoveAttachment}
      />,
    );
    const file = new File(["brief"], "brief.pdf", { type: "application/pdf" });
    const input = view.container.querySelector('input[type="file"]');
    expect(input).toBeTruthy();
    fireEvent.change(input as HTMLInputElement, { target: { files: [file] } });
    expect(onAttachFiles).toHaveBeenCalledWith([file]);
    expect(screen.getByRole("group", { name: "Attached files" }).textContent).toContain("brief.pdf");
    expect(screen.getByRole("group", { name: "Attached files" }).textContent).toContain("2.0 KB");
    fireEvent.click(screen.getByRole("button", { name: "Remove brief.pdf" }));
    expect(onRemoveAttachment).toHaveBeenCalledWith("brief.pdf");
  });

  it("keeps send available but disabled while an attachment upload finishes", () => {
    const onSubmit = vi.fn();
    render(
      <ChatMessageComposer
        value="Read this brief"
        onChange={vi.fn()}
        onSubmit={onSubmit}
        onStop={vi.fn()}
        onRetry={vi.fn()}
        busy={false}
        streaming={false}
        failed={false}
        onAttachFiles={vi.fn()}
        attachmentsUploading
      />,
    );
    expect((screen.getByRole("button", { name: "Send message" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("group", { name: "Attached files" }).textContent).toContain("Uploading");
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter", shiftKey: false });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("keeps the textbox editable while a response is streaming", () => {
    render(<ChatMessageComposer value="Draft" onChange={vi.fn()} onSubmit={vi.fn()} onStop={vi.fn()} onRetry={vi.fn()} busy={true} streaming={true} failed={false} />);
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).disabled).toBe(false);
  });

  it("queues the draft on Enter while streaming instead of submitting or interrupting", () => {
    const onEnqueue = vi.fn();
    const onChange = vi.fn();
    const onSubmit = vi.fn();
    const queue = { items: [], paused: false, onEnqueue, onEditItem: vi.fn(), onRemoveItem: vi.fn() };
    render(<ChatMessageComposer value="Follow up on the tests" onChange={onChange} onSubmit={onSubmit} onStop={vi.fn()} onRetry={vi.fn()} busy={true} streaming={true} failed={false} queue={queue} />);
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter", shiftKey: false });
    expect(onEnqueue).toHaveBeenCalledWith("Follow up on the tests");
    expect(onChange).toHaveBeenCalledWith("");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("queues the draft from the send button while streaming and never submits mid-stream", () => {
    const onEnqueue = vi.fn();
    const onSubmit = vi.fn((event: React.FormEvent<HTMLFormElement>) => event.preventDefault());
    const queue = { items: [], paused: false, onEnqueue, onEditItem: vi.fn(), onRemoveItem: vi.fn() };
    render(<ChatMessageComposer value="Also check the logs" onChange={vi.fn()} onSubmit={onSubmit} onStop={vi.fn()} onRetry={vi.fn()} busy={true} streaming={true} failed={false} queue={queue} />);
    const button = screen.getByRole("button", { name: "Queue message" }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(onEnqueue).toHaveBeenCalledWith("Also check the logs");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("keeps the send action disabled while streaming when no queue is wired", () => {
    render(<ChatMessageComposer value="Draft" onChange={vi.fn()} onSubmit={vi.fn()} onStop={vi.fn()} onRetry={vi.fn()} busy={true} streaming={true} failed={false} />);
    expect((screen.getByRole("button", { name: "Send message" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("does not queue an empty draft", () => {
    const onEnqueue = vi.fn();
    const queue = { items: [], paused: false, onEnqueue, onEditItem: vi.fn(), onRemoveItem: vi.fn() };
    render(<ChatMessageComposer value="   " onChange={vi.fn()} onSubmit={vi.fn()} onStop={vi.fn()} onRetry={vi.fn()} busy={true} streaming={true} failed={false} queue={queue} />);
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter", shiftKey: false });
    expect(onEnqueue).not.toHaveBeenCalled();
  });

  it("lists queued follow-ups in order with edit and remove actions", () => {
    const onEditItem = vi.fn();
    const onRemoveItem = vi.fn();
    const queue = {
      items: [{ id: "one", text: "First follow-up" }, { id: "two", text: "Second follow-up" }],
      paused: false,
      onEnqueue: vi.fn(),
      onEditItem,
      onRemoveItem,
    };
    render(<ChatMessageComposer value="" onChange={vi.fn()} onSubmit={vi.fn()} onStop={vi.fn()} onRetry={vi.fn()} busy={true} streaming={true} failed={false} queue={queue} />);
    const tray = screen.getByRole("group", { name: "Queued messages" });
    expect(tray.textContent).toContain("2 queued");
    expect(tray.textContent).toContain("Sends when the response finishes");
    expect(tray.textContent).toContain("First follow-up");
    expect(tray.textContent).toContain("Second follow-up");
    const edits = screen.getAllByRole("button", { name: "Edit queued message" });
    fireEvent.click(edits[0]!);
    expect(onEditItem).toHaveBeenCalledWith("one");
    fireEvent.click(screen.getByRole("button", { name: "Remove queued message 2" }));
    expect(onRemoveItem).toHaveBeenCalledWith("two");
  });

  it("disables queued-message editing while the composer holds a draft", () => {
    const queue = {
      items: [{ id: "one", text: "Queued" }],
      paused: false,
      onEnqueue: vi.fn(),
      onEditItem: vi.fn(),
      onRemoveItem: vi.fn(),
    };
    render(<ChatMessageComposer value="Unsent draft" onChange={vi.fn()} onSubmit={vi.fn()} onStop={vi.fn()} onRetry={vi.fn()} busy={true} streaming={true} failed={false} queue={queue} />);
    expect((screen.getByRole("button", { name: "Edit queued message" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("says the queue is paused after the person stopped the response", () => {
    const queue = {
      items: [{ id: "one", text: "Queued" }],
      paused: true,
      onEnqueue: vi.fn(),
      onEditItem: vi.fn(),
      onRemoveItem: vi.fn(),
    };
    render(<ChatMessageComposer value="" onChange={vi.fn()} onSubmit={vi.fn()} onStop={vi.fn()} onRetry={vi.fn()} busy={false} streaming={false} failed={false} queue={queue} />);
    expect(screen.getByRole("group", { name: "Queued messages" }).textContent).toContain("Paused until you send a message");
  });

  it("picks a Create output from the keyboard and clears it when the active one is chosen again", async () => {
    const onCreateChange = vi.fn();
    const props = { value: "", onChange: vi.fn(), onSubmit: vi.fn(), onStop: vi.fn(), onRetry: vi.fn(), busy: false, streaming: false, failed: false, onCreateChange };
    const view = render(<ChatMessageComposer {...props} />);
    const choose = async (name: string) => {
      const trigger = screen.getByRole("button", { name: "Add to message" });
      trigger.focus();
      await act(async () => { fireEvent.keyDown(trigger, { key: "ArrowDown" }); });
      await act(async () => { screen.getByRole("menuitemradio", { name }).focus(); });
      await act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: "Enter" }); });
    };
    await choose("Report");
    expect(onCreateChange).toHaveBeenLastCalledWith("report");
    expect(screen.queryByRole("menu")).toBeNull();
    view.rerender(<ChatMessageComposer {...props} createChoice="report" />);
    await choose("Report");
    expect(onCreateChange).toHaveBeenLastCalledWith(undefined);
  });
});

describe("ChatMessageComposer key hints", () => {
  const base = { onChange: vi.fn(), onSubmit: vi.fn(), onStop: vi.fn(), onRetry: vi.fn(), busy: false, failed: false };

  it("shows the send keys only once there is a draft", () => {
    const view = render(<ChatMessageComposer value="" streaming={false} {...base} />);
    expect(screen.queryByTestId("composer-key-hint")).toBeNull();
    view.rerender(<ChatMessageComposer value="Draft" streaming={false} {...base} />);
    expect(screen.getByTestId("composer-key-hint").textContent).toBe("↵ send · ⇧↵ new line");
  });

  it("says Enter queues while a response streams", () => {
    const queue = { items: [], paused: false, onEnqueue: vi.fn(), onEditItem: vi.fn(), onRemoveItem: vi.fn() };
    render(<ChatMessageComposer value="Next question" streaming queue={queue} {...base} />);
    expect(screen.getByTestId("composer-key-hint").textContent).toBe("· ↵ queue");
  });
});
