// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EmployeeRuntimeDelegation, EmployeeRuntimeExecution, EmployeeRuntimeMessage } from "@shiba/shared";
import { queueRuntimeMessage } from "../../runtime-drafts";
import { ComposerModelGateProvider } from "../ComposerModelGate";
import { BotRuntimeChat } from "./BotRuntimeChat";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const encoder = new TextEncoder();
const execution: EmployeeRuntimeExecution = {
  id: "run_1", conversationId: "thread-1", mode: "chat", status: "running", checkpoint: "inference", createdAt: 1, updatedAt: 1,
};
const assistant: EmployeeRuntimeMessage = { id: "msg_a", conversationId: "thread-1", role: "assistant", content: "Hello there", createdAt: 2 };
const user: EmployeeRuntimeMessage = { id: "msg_u", conversationId: "thread-1", role: "user", content: "hello?", createdAt: 1 };

function streamResponse(events: unknown[]): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const event of events) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      controller.close();
    },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

function json(body: unknown): Response {
  return Response.json(body);
}

describe("BotRuntimeChat", () => {
  it("streams an answer without sandbox setup and reloads the persisted thread", async () => {
    const workspaceId = `ws_${"a".repeat(24)}`;
    let stateReads = 0;
    const calls: Array<{ path: string; init?: RequestInit }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      calls.push({ path, init });
      if (path.includes("/runtime/state")) {
        stateReads += 1;
        return json(stateReads === 1
          ? { conversationId: "thread-1", messages: [], memories: [], executions: [] }
          : { conversationId: "thread-1", messages: [user, assistant], memories: [], executions: [{ ...execution, status: "completed" }] });
      }
      if (path.includes("/runtime/chat/stream")) {
        return streamResponse([
          { type: "execution", execution },
          { type: "tool", tool: { toolCallId: "tool-1", toolName: "tool_search", state: "call", input: { query: "mail" } } },
          { type: "tool", tool: { toolCallId: "tool-1", toolName: "tool_search", state: "result", output: { actions: [] } } },
          { type: "delta", text: "Hello" },
          { type: "delta", text: " there" },
          { type: "done", execution: { ...execution, status: "completed" }, message: assistant, answer: assistant.content },
        ]);
      }
      throw new Error(`unexpected fetch ${path}`);
    }));
    render(<BotRuntimeChat agentId="agent-1" workspaceId={workspaceId} conversationId="thread-1" />);
    expect(await screen.findByText(/Ask a question, draft a plan/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Runtime message/), { target: { value: "hello?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send runtime message" }));
    expect(await screen.findByText("Hello there")).toBeTruthy();
    expect(screen.getByLabelText("Runtime tool activity").textContent).toContain("tool search");
    await waitFor(() => expect(stateReads).toBeGreaterThan(1));
    const stream = calls.find((call) => call.path.includes("/runtime/chat/stream"));
    expect(JSON.parse(String(stream?.init?.body))).toEqual({ conversationId: "thread-1", message: "hello?", mode: "chat" });
    expect(new Headers(stream?.init?.headers).get("X-Shiba-Workspace")).toBe(workspaceId);
    expect(screen.queryByText(/sandbox setup/i)).toBeNull();
    // A quiet chat has no status, no counter and no control that never works.
    expect(screen.queryByLabelText("Current employee activity")).toBeNull();
    expect(screen.queryByText(/Ready|% context|12,000/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Add to message" })).toBeNull();
  });

  it("renders assistant markdown as formatted content", async () => {
    const markdownAssistant: EmployeeRuntimeMessage = {
      ...assistant,
      content: "**Findings**\n\n- Technical setup\n- Content plan\n\n`robots.txt`",
    };
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.includes("/runtime/state")) return json({ conversationId: "thread-1", messages: [user, markdownAssistant], memories: [], executions: [] });
      throw new Error(`unexpected fetch ${path}`);
    }));
    render(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" />);

    const heading = await screen.findByText("Findings");
    expect(heading.tagName).toBe("STRONG");
    expect((await screen.findByText("Technical setup")).closest("li")).toBeTruthy();
    expect((await screen.findByText("robots.txt")).tagName).toBe("CODE");
    expect(screen.queryByText("**Findings**")).toBeNull();
  });

  it("does not resume routine or recovery executions that have no durable stream", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      calls.push(path);
      if (path.includes("/runtime/state")) return json({ conversationId: "thread-1", messages: [user], memories: [], executions: [execution] });
      throw new Error(`unexpected fetch ${path}`);
    }));
    render(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" />);

    expect(await screen.findByText("hello?")).toBeTruthy();
    await waitFor(() => expect(calls.some((path) => path.includes("/runtime/state"))).toBe(true));
    expect(calls.some((path) => path.includes("/runtime/chat/stream/resume"))).toBe(false);
    expect((screen.getByLabelText(/Runtime message/) as HTMLTextAreaElement).disabled).toBe(false);
  });

  it("automatically resumes a live runtime stream after reload", async () => {
    let stateReads = 0;
    const resumeBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path.includes("/runtime/state")) {
        stateReads += 1;
        return json(stateReads === 1
          ? { conversationId: "thread-1", messages: [user], memories: [], executions: [{ ...execution, resumable: true }] }
          : { conversationId: "thread-1", messages: [user, assistant], memories: [], executions: [{ ...execution, status: "completed" }] });
      }
      if (path.includes("/runtime/chat/stream/resume")) {
        resumeBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        const events = [
          { type: "execution", execution },
          { type: "delta", text: "Hello" },
          { type: "delta", text: " there" },
          { type: "done", execution: { ...execution, status: "completed" }, message: assistant, answer: assistant.content },
        ];
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            events.forEach((event, index) => controller.enqueue(encoder.encode(`id: ${index + 1}\ndata: ${JSON.stringify(event)}\n\n`)));
            controller.close();
          },
        });
        return new Response(body, { headers: { "content-type": "text/event-stream" } });
      }
      throw new Error(`unexpected fetch ${path}`);
    }));
    render(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" />);

    expect(await screen.findByText("Hello there")).toBeTruthy();
    await waitFor(() => expect(resumeBodies).toEqual([{ conversationId: "thread-1", executionId: "run_1", afterSeq: 0 }]));
    await waitFor(() => expect(stateReads).toBeGreaterThan(1));
    expect(screen.getByText("Employee replied.")).toBeTruthy();
  });

  it("does not restore a failed send over the newly selected thread's draft", async () => {
    const streamControl: { current: ReadableStreamDefaultController<Uint8Array> | null } = { current: null };
    let stateReads = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.includes("/runtime/state")) {
        stateReads += 1;
        return json({ conversationId: new URL(path, "https://x").searchParams.get("conversationId") ?? "thread-1", messages: [], memories: [], executions: [] });
      }
      if (path.includes("/runtime/chat/stream")) {
        return new Response(new ReadableStream<Uint8Array>({
          start(controller) {
            streamControl.current = controller;
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "execution", execution })}\n\n`));
          },
        }), { headers: { "content-type": "text/event-stream" } });
      }
      throw new Error(`unexpected fetch ${path}`);
    }));

    function Harness() {
      const [conversationId, setConversationId] = useState("thread-1");
      const [draft, setDraft] = useState("");
      return <>
        <button type="button" onClick={() => setConversationId("thread-2")}>Switch thread</button>
        <BotRuntimeChat agentId="agent-1" conversationId={conversationId} draft={draft} onDraftChange={setDraft} />
      </>;
    }

    render(<Harness />);
    const box = () => screen.getByLabelText(/Runtime message/) as HTMLTextAreaElement;
    fireEvent.change(box(), { target: { value: "old thread prompt" } });
    fireEvent.click(screen.getByRole("button", { name: "Send runtime message" }));
    await waitFor(() => expect(streamControl.current).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Switch thread" }));
    fireEvent.change(box(), { target: { value: "new thread draft" } });
    streamControl.current?.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "error", error: "Employee inference failed.", execution: { ...execution, status: "failed" } })}\n\n`));
    streamControl.current?.close();
    await waitFor(() => expect(stateReads).toBe(3));
    expect(box().value).toBe("new thread draft");
  });

  it("does not restore a prompt the runtime already persisted when inference fails", async () => {
    let stateReads = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.includes("/runtime/state")) {
        stateReads += 1;
        return json(stateReads === 1
          ? { conversationId: "thread-1", messages: [], memories: [], executions: [] }
          : { conversationId: "thread-1", messages: [user], memories: [], executions: [{ ...execution, status: "failed" }] });
      }
      if (path.includes("/runtime/chat/stream")) {
        return streamResponse([
          { type: "execution", execution },
          { type: "error", error: "Employee inference failed.", execution: { ...execution, status: "failed" } },
        ]);
      }
      throw new Error(`unexpected fetch ${path}`);
    }));
    render(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" />);
    const box = screen.getByLabelText(/Runtime message/) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "hello?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send runtime message" }));
    expect(await screen.findByText("Employee couldn't reply. Try again.")).toBeTruthy();
    await waitFor(() => expect(stateReads).toBeGreaterThan(1));
    expect(box.value).toBe("");
    expect(screen.getByText("hello?")).toBeTruthy();
  });

  describe("when the key or the account refuses a message", () => {
    /** The server keeps each message. It refuses the first `refusals` messages and answers the next one. */
    function refuse(code: "bad_key" | "no_credit" | "busy", refusals: number) {
      const messages: EmployeeRuntimeMessage[] = [];
      vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        if (path.includes("/runtime/state")) return json({ conversationId: "thread-1", messages: [...messages], memories: [], executions: [] });
        if (!path.includes("/runtime/chat/stream")) throw new Error(`unexpected fetch ${path}`);
        const { message } = JSON.parse(String(init?.body)) as { message: string };
        messages.push({ ...user, id: `msg_${messages.length}`, content: message });
        if (messages.length <= refusals) return streamResponse([{ type: "execution", execution }, { type: "error", error: "It was refused.", code, execution: { ...execution, status: "failed", code } }]);
        messages.push(assistant);
        return streamResponse([{ type: "done", execution, message: assistant, answer: assistant.content }]);
      }));
    }
    const box = () => screen.getByLabelText(/Runtime message/) as HTMLTextAreaElement;
    const send = () => fireEvent.click(screen.getByRole("button", { name: "Send runtime message" }));

    it.each(["bad_key", "no_credit"] as const)("puts the text back, leads to the AI settings and shows the message once after a second send (%s)", async (code) => {
      refuse(code, 1);
      const onOpenAiSettings = vi.fn();
      render(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" onOpenAiSettings={onOpenAiSettings} />);
      fireEvent.change(box(), { target: { value: "hello?" } });
      send();
      expect((await screen.findByRole("alert")).textContent).toBe("It was refused.");
      fireEvent.click(screen.getByRole("button", { name: "Open AI settings" }));
      expect(onOpenAiSettings).toHaveBeenCalledOnce();
      await waitFor(() => expect(box().value).toBe("hello?"));
      await waitFor(() => expect((screen.getByRole("button", { name: "Send runtime message" }) as HTMLButtonElement).disabled).toBe(false));
      send();
      expect(await screen.findByText("Hello there")).toBeTruthy();
      expect(within(screen.getByRole("log")).getAllByText("hello?")).toHaveLength(1);
      expect(box().value).toBe("");
      expect(screen.queryByRole("button", { name: "Open AI settings" })).toBeNull();
    });

    it("keeps what the person typed in the meantime, and gives no button to a person who cannot change the settings", async () => {
      refuse("bad_key", 1);
      render(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" />);
      fireEvent.change(box(), { target: { value: "hello?" } });
      send();
      fireEvent.change(box(), { target: { value: "One more thing" } });
      await screen.findByRole("alert");
      expect(box().value).toBe("One more thing");
      expect(screen.queryByRole("button", { name: "Open AI settings" })).toBeNull();
    });

    it("gives no button for a fault that the settings do not end", async () => {
      refuse("busy", 1);
      render(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" onOpenAiSettings={vi.fn()} />);
      fireEvent.change(box(), { target: { value: "hello?" } });
      send();
      await screen.findByRole("alert");
      expect(screen.queryByRole("button", { name: "Open AI settings" })).toBeNull();
    });
  });

  it("switches Send off without a key, and connects the reason with the button and the message box", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ conversationId: "thread-1", messages: [], memories: [], executions: [] })));
    render(<ComposerModelGateProvider value={{ blocked: true, notice: "Connect an AI key to chat with employees." }}><BotRuntimeChat agentId="agent-1" conversationId="thread-1" /></ComposerModelGateProvider>);
    const box = screen.getByLabelText(/Runtime message/);
    fireEvent.change(box, { target: { value: "hello?" } });
    const send = screen.getByRole("button", { name: "Send runtime message" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    for (const control of [send, box])
      expect(document.getElementById(control.getAttribute("aria-describedby")!)?.textContent).toBe("Connect an AI key to chat with employees.");
  });

  it("keeps the typed text and says why when another turn still runs", async () => {
    let stateReads = 0;
    let endRunningReply: () => void = () => undefined;
    const sentence = "This employee is still answering. Wait for the reply, then send your message again.";
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.includes("/runtime/state")) {
        stateReads += 1;
        const executions = stateReads === 2 ? [{ ...execution, resumable: true }] : [];
        return json({ conversationId: "thread-1", messages: stateReads > 2 ? [user, assistant] : [], memories: [], executions });
      }
      if (path.includes("/runtime/chat/stream/resume")) {
        return new Response(new ReadableStream<Uint8Array>({
          start(controller) {
            endRunningReply = () => {
              controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "done", execution, message: assistant, answer: "" })}\n\n`));
              controller.close();
            };
          },
        }), { headers: { "content-type": "text/event-stream" } });
      }
      return Response.json({ error: sentence }, { status: 409 });
    }));
    render(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" />);
    const box = screen.getByLabelText(/Runtime message/) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "second question" } });
    fireEvent.click(screen.getByRole("button", { name: "Send runtime message" }));
    // The chat attaches to the running reply, and the reason stays until that reply ends.
    await screen.findByRole("button", { name: "Stop generating" });
    expect(screen.getByText(sentence)).toBeTruthy();
    expect(box.value).toBe("second question");
    endRunningReply();
    expect(await screen.findByText("Hello there")).toBeTruthy();
    expect(screen.queryByText(sentence)).toBeNull();
    expect(box.value).toBe("second question");
  });

  it("holds a message from Home until the running reply ends, then sends it once", async () => {
    let endRunningReply: () => void = () => undefined;
    let ended = false;
    const sent: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path.includes("/runtime/state")) return json({ conversationId: "default", messages: [], memories: [], executions: ended ? [] : [{ ...execution, resumable: true }] });
      if (path.includes("/runtime/chat/stream/resume")) return new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          endRunningReply = () => {
            ended = true;
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "done", execution, message: assistant, answer: "" })}\n\n`));
            controller.close();
          };
        },
      }), { headers: { "content-type": "text/event-stream" } });
      sent.push(JSON.parse(String(init?.body)));
      return streamResponse([{ type: "done", execution, message: assistant, answer: assistant.content }]);
    }));
    queueRuntimeMessage(undefined, "agent-1", "second question");
    render(<BotRuntimeChat agentId="agent-1" conversationId="default" />);
    await screen.findByRole("button", { name: "Stop generating" });
    expect(sent).toEqual([]);
    endRunningReply();
    await waitFor(() => expect(sent).toEqual([{ conversationId: "default", message: "second question", mode: "chat" }]));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Stop generating" })).toBeNull());
    expect(sent).toHaveLength(1);
    expect((screen.getByLabelText(/Runtime message/) as HTMLTextAreaElement).value).toBe("");
  });

  it("shows a cut answer with its sentence, also after a reload", async () => {
    const sentence = "The answer was cut off. The text so far is saved.";
    const failed = { ...execution, status: "failed" as const, code: "cut_off" as const, error: sentence };
    let stateReads = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes("/runtime/state")) {
        stateReads += 1;
        return json({ conversationId: "thread-1", messages: stateReads === 1 ? [] : [user, { ...assistant, executionId: "run_1" }], memories: [], executions: stateReads === 1 ? [] : [failed] });
      }
      return streamResponse([{ type: "execution", execution }, { type: "delta", text: "Hello there" }, { type: "error", error: sentence, code: "cut_off", execution: failed }]);
    }));
    render(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" />);
    fireEvent.change(screen.getByLabelText(/Runtime message/), { target: { value: "hello?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send runtime message" }));
    expect((await screen.findByRole("alert")).textContent).toBe(sentence);
    await waitFor(() => expect(stateReads).toBe(2));
    expect(screen.getAllByText(sentence)).toHaveLength(1);
    cleanup();
    render(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" />);
    expect((await screen.findByText(sentence)).closest("li")?.textContent).toContain("Hello there");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["employee_archived", "This employee is archived. Restore it to chat."],
    ["some_new_code", "The employee did not answer (403)."],
  ])("never shows the raw code %s", async (code, sentence) => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input).includes("/runtime/state")
      ? json({ conversationId: "thread-1", messages: [], memories: [], executions: [] })
      : Response.json({ ok: false, error: code }, { status: 403 })));
    render(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" />);
    fireEvent.change(screen.getByLabelText(/Runtime message/), { target: { value: "hello?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send runtime message" }));
    expect((await screen.findByRole("alert")).textContent).toBe(sentence);
  });

  it("keeps drafts separate when the selected thread changes or the surface unmounts", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const conversationId = new URL(String(input), "https://x").searchParams.get("conversationId") ?? "thread-1";
      return json({ conversationId, messages: [], memories: [], executions: [] });
    }));
    const { rerender } = render(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" />);
    const box = () => screen.getByLabelText(/Runtime message/) as HTMLTextAreaElement;
    fireEvent.change(box(), { target: { value: "first thread draft" } });
    rerender(<BotRuntimeChat agentId="agent-1" conversationId="thread-2" />);
    expect(box().value).toBe("");
    fireEvent.change(box(), { target: { value: "second thread draft" } });
    rerender(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" />);
    expect(box().value).toBe("first thread draft");
    rerender(<BotRuntimeChat agentId="agent-1" conversationId="thread-2" />);
    expect(box().value).toBe("second thread draft");
    cleanup();
    render(<BotRuntimeChat agentId="agent-1" conversationId="thread-2" />);
    expect((screen.getByLabelText(/Runtime message/) as HTMLTextAreaElement).value).toBe("second thread draft");
  });

  it("appends a conversation starter without erasing an unsent draft", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ conversationId: "thread-1", messages: [], memories: [], executions: [] })));
    render(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" />);
    const box = screen.getByLabelText(/Runtime message/) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "Please keep this draft" } });
    fireEvent.click(await screen.findByRole("button", { name: "Explain what this employee can help with" }));
    expect(box.value).toBe("Please keep this draft\n\nExplain what this employee can help with");
  });

  it("constrains long unbroken message tokens and composer growth", async () => {
    const token = "x".repeat(240);
    vi.stubGlobal("fetch", vi.fn(async () => json({
      conversationId: "thread-1",
      messages: [{ ...user, content: token }],
      memories: [],
      executions: [],
    })));
    render(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" variant="main" />);
    const bubble = await screen.findByText(token);
    expect(bubble.className).toContain("max-w-full");
    expect(bubble.className).toContain("wrap-anywhere");
    const box = screen.getByLabelText(/Runtime message/) as HTMLTextAreaElement;
    expect(box.className).toContain("max-h-64");
    expect(box.parentElement?.className).toContain("shrink-0");
  });

  it("keeps an oversized draft in the composer instead of posting it", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      calls.push(path);
      if (path.includes("/runtime/state")) return json({ conversationId: "thread-1", messages: [], memories: [], executions: [] });
      throw new Error(`unexpected fetch ${path}`);
    }));
    render(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" />);
    const oversized = "x".repeat(12001);
    const box = screen.getByLabelText(/Runtime message/) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "x".repeat(10_799) } });
    expect(screen.queryByText(/characters/)).toBeNull();
    fireEvent.change(box, { target: { value: "x".repeat(10_800) } });
    expect(screen.getByText("1,200 characters left.")).toBeTruthy();
    fireEvent.change(box, { target: { value: oversized } });
    expect(screen.getByText("This message is too long. Remove 1 character.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Send runtime message" }));
    expect(await screen.findByText(/12,000 characters or fewer/)).toBeTruthy();
    expect(box.value).toBe(oversized);
    expect(calls.some((path) => path.includes("/runtime/chat/stream"))).toBe(false);
  });

  it("clears the selected runtime conversation after confirmation", async () => {
    const clearBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path.includes("/runtime/state")) return json({ conversationId: "thread-1", messages: [user, assistant], memories: [], executions: [] });
      if (path.includes("/runtime/clear")) {
        clearBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return json({ ok: true });
      }
      throw new Error(`unexpected fetch ${path}`);
    }));
    render(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Clear chat" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear all messages" }));
    await waitFor(() => expect(clearBodies).toEqual([{ conversationId: "thread-1" }]));
  });

  it("shows the inspectable working context summary when one exists", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({
      conversationId: "thread-1", messages: [user, assistant], memories: [], executions: [],
      conversationSummary: { conversationId: "thread-1", summary: "User prefers concise launch updates.", throughMessageId: "msg_a", messageCount: 26, createdAt: 1, updatedAt: 2 },
    })));
    render(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" />);
    expect(await screen.findByText("Working context summary · 26 messages")).toBeTruthy();
    expect(screen.getByText("User prefers concise launch updates.")).toBeTruthy();
    expect(screen.getByLabelText("Runtime context monitor").textContent).toContain("0/36 unsummarized");
    expect(screen.getByRole("progressbar", { name: "Unsummarized runtime context" }).getAttribute("aria-valuenow")).toBe("0");
    expect(screen.getByText("26 earlier messages compacted into working memory.")).toBeTruthy();
  });

  it("says that a chat is long only when it is near its limit", async () => {
    let count = 28;
    vi.stubGlobal("fetch", vi.fn(async () => json({
      conversationId: "thread-long", messages: Array.from({ length: count }, (_, index) => ({ ...user, id: `msg_${index}`, content: `Message ${index}` })), memories: [], executions: [],
    })));
    render(<BotRuntimeChat agentId="agent-1" conversationId="thread-long" />);
    await screen.findByText("Message 27");
    expect(screen.queryByText(/This chat is long/)).toBeNull();
    cleanup();
    count = 30;
    render(<BotRuntimeChat agentId="agent-1" conversationId="thread-long" />);
    expect(await screen.findByText(/This chat is long/)).toBeTruthy();
  });

  it("recovers interrupted work against the selected thread", async () => {
    let recovered = false;
    const recoverBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path.includes("/runtime/state")) {
        return json({
          conversationId: "thread-1", messages: [user], memories: [],
          executions: recovered ? [] : [{ ...execution, status: "running", checkpoint: "inference", recoverable: true }],
          permissions: { canRecover: true },
        });
      }
      if (path.includes("/runtime/recover")) {
        recoverBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        recovered = true;
        return json({ interrupted: 1, recovered: 1, completed: 0, failed: 0, skipped: 0 });
      }
      throw new Error(`unexpected fetch ${path}`);
    }));
    render(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Recover interrupted work" }));
    await waitFor(() => expect(recoverBodies).toEqual([{ conversationId: "thread-1" }]));
    await waitFor(() => expect(screen.queryByText("Some work was interrupted. You can recover it.")).toBeNull());
  });

  it("tells a person who cannot recover to send the message again, until they did", async () => {
    let executions: unknown[] = [{ ...execution, status: "interrupted", recoverable: true }];
    vi.stubGlobal("fetch", vi.fn(async () => json({ conversationId: "thread-1", messages: [user], memories: [], executions, permissions: { canRecover: false } })));
    const view = render(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" />);
    expect(await screen.findByText("The last reply was interrupted. Send your message again.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Recover interrupted work" })).toBeNull();
    view.unmount();
    executions = [{ ...execution, id: "run_2", status: "completed" }, ...executions];
    render(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" />);
    expect(await screen.findByText("hello?")).toBeTruthy();
    expect(screen.queryByText(/was interrupted/)).toBeNull();
  });

  describe("approvals", () => {
    const workspaceId = `ws_${"a".repeat(24)}`;
    const approval = { approvalId: "eap-1", employeeId: "agent-1", actorId: "member@example.test", executionContextId: "run_1", action: "tasks_create", payload: { title: "Send the invoice" }, expiresAt: Date.now() + 60_000 };
    /** Answers as the approvals address does, and records each decision. */
    function api(approvals: unknown[], decide: () => Response = () => json({ ok: true })) {
      const decisions: Array<{ path: string; body: unknown }> = [];
      vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        expect(new Headers(init?.headers).get("X-Shiba-Workspace")).toBe(workspaceId);
        if (path.includes("/runtime/state")) return json({ conversationId: "thread-1", messages: [user, assistant], memories: [], executions: [{ ...execution, status: "completed" }] });
        if (init?.method !== "POST") return json({ approvals });
        decisions.push({ path, body: JSON.parse(String(init.body)) });
        approvals = [];
        return decide();
      }));
      render(<BotRuntimeChat agentId="agent-1" workspaceId={workspaceId} conversationId="thread-1" employeeNames={{ "agent-1": "Ledger" }} />);
      return decisions;
    }

    it("says why an important app action waits for a person", async () => {
      api([{ ...approval, action: "integrations.execute", payload: { toolkitSlug: "shopify", toolSlug: "shopify.create_refund", arguments: { amount: 25 } }, importantReason: "money" }]);
      const card = await screen.findByRole("region", { name: "Waiting for your approval" });
      expect(card.textContent).toContain("Ledger needs your approval: shopify.create_refund");
      expect(card.textContent).toContain("This can move money, change a price or change a campaign. A person must approve it.");
    });

    it("shows this employee's open requests in the workspace, and says what to do after a yes", async () => {
      const decisions = api([approval, { ...approval, approvalId: "eap-2", employeeId: "agent-2" }, { ...approval, approvalId: "eap-3", expiresAt: 1 }, { ...approval, approvalId: "eap-4", employeeContext: {} }]);
      const card = await screen.findByRole("region", { name: "Waiting for your approval" });
      expect(card.textContent).toContain("Ledger needs your approval: tasks create Asked by member@example.test.");
      expect(screen.getByLabelText("Exact request: tasks create").textContent).toContain("Send the invoice");
      expect(screen.getAllByRole("button", { name: /^Approve:/ })).toHaveLength(1);
      fireEvent.click(screen.getByRole("button", { name: "Approve: tasks create" }));
      const next = await screen.findByText(/^Approved\. Nothing ran yet\. Send "Go on" before .+, and Ledger does this once\.$/);
      await waitFor(() => expect(document.activeElement === next).toBe(true));
      expect(decisions).toEqual([{ path: "/api/employee-tools/approvals/eap-1", body: { employeeId: "agent-1", approved: true } }]);
      expect(screen.queryByRole("region", { name: "Waiting for your approval" })).toBeNull();
    });

    it("points to the other chat when the request came from there", async () => {
      api([{ ...approval, executionContextId: "run_other" }]);
      fireEvent.click(await screen.findByRole("button", { name: "Approve: tasks create" }));
      expect(await screen.findByText(/In the chat that asked for it, send "Go on"/)).toBeTruthy();
    });

    it.each([
      ["a no", () => json({ ok: true }), "Declined. Ledger will not do this."],
      ["a refused decision", () => Response.json({ error: "approval_not_decidable" }, { status: 409 }), "Your decision was not saved. The request may be too old. Ask Ledger again."],
    ])("answers %s in plain words", async (_name, decide, sentence) => {
      const decisions = api([approval], decide);
      fireEvent.click(await screen.findByRole("button", { name: "Decline: tasks create" }));
      expect(await screen.findByText(sentence)).toBeTruthy();
      expect(decisions).toMatchObject([{ body: { approved: false } }]);
    });
  });

  it("opens at the newest message and follows new text only while the reader is there", async () => {
    let finish: (() => void) | undefined;
    let push: ((event: unknown) => void) | undefined;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes("/runtime/state")) return json({ conversationId: "thread-1", messages: [user, assistant], memories: [], executions: [] });
      if (!String(input).includes("/chat/stream")) return json({});
      return new Response(new ReadableStream<Uint8Array>({ start(controller) {
        push = (event) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        finish = () => controller.close();
      } }));
    }));
    let height = 1000;
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(() => height);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
    render(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" />);
    await screen.findByText("Hello there");
    const list = screen.getByRole("log").parentElement!;
    const lookAt = (top: number) => { list.scrollTop = top; fireEvent.scroll(list); };
    const write = async (text: string) => {
      height += 100;
      push?.({ type: "delta", text });
      await screen.findByText(new RegExp(`${text}$`));
    };
    expect(list.scrollTop).toBe(1000);
    lookAt(200);
    fireEvent.change(screen.getByLabelText(/Runtime message/), { target: { value: "And now?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send runtime message" }));
    await waitFor(() => expect(push).toBeDefined());
    // Sending is a reason to look at the newest message.
    expect(list.scrollTop).toBe(1000);
    await write("one");
    expect(list.scrollTop).toBe(1100);
    lookAt(200);
    await write("two");
    expect(list.scrollTop).toBe(200);
    lookAt(870);
    await write("three");
    expect(list.scrollTop).toBe(1300);
    push?.({ type: "done", execution: { ...execution, status: "completed" }, message: assistant, answer: "" });
    finish?.();
    vi.restoreAllMocks();
  });

  it("surfaces delegated employee work with its status, task, and permission ceiling", async () => {
    const delegation: EmployeeRuntimeDelegation = {
      id: "del_1", conversationId: "thread-1", parentExecutionId: "run_1", childEmployeeId: "child-1", childConversationId: "child-thread-1",
      status: "completed", task: "Research the release-risk tradeoffs", result: "status: completed\nEvidence: inspected the runtime path\nDelegation stayed inside the approval boundary.",
      lineage: { delegationId: "del_1", rootDelegationId: "del_1", parentDelegationId: null, hop: 1, employeePath: ["agent-1", "child-1"] },
      permissionCeiling: ["employee.invoke"], createdAt: 1, updatedAt: 2,
    };
    vi.stubGlobal("fetch", vi.fn(async () => json({ conversationId: "thread-1", messages: [user, assistant], memories: [], executions: [], delegations: [delegation] })));
    render(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" employeeNames={{ "child-1": "Research Analyst" }} />);
    const activity = await screen.findByLabelText("Employee delegation activity");
    expect(activity.textContent).toContain("Research Analyst");
    expect(activity.textContent).toContain("completed");
    expect(activity.textContent).toContain("Research the release-risk tradeoffs");
    expect(activity.textContent).toContain("1 inherited permission");
    expect(activity.textContent).toContain("child cannot widen access");
    expect(activity.textContent).toContain("Delegation stayed inside the approval boundary.");
  });

  it("waits for a slow state read while the employee asks another one", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const timeout = new AbortController();
    const timeouts = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeout.signal);
    try {
      let stateReads = 0;
      vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        if (path.includes("/runtime/state")) {
          stateReads += 1;
          if (stateReads === 1) return json({ conversationId: "thread-1", messages: [], memories: [], executions: [] });
          return new Promise<Response>((_resolve, reject) => { init?.signal?.addEventListener("abort", () => reject(new Error("The request timed out."))); });
        }
        return new Response(new ReadableStream<Uint8Array>({
          start(controller) {
            for (const event of [
              { type: "execution", execution },
              { type: "tool", tool: { toolCallId: "tool-1", toolName: "delegate_agent", state: "call", input: {} } },
            ]) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
          },
        }), { headers: { "content-type": "text/event-stream" } });
      }));
      render(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" />);
      await screen.findByText(/Ask a question, draft a plan/);
      fireEvent.change(screen.getByLabelText(/Runtime message/), { target: { value: "Ask the writer" } });
      fireEvent.click(screen.getByRole("button", { name: "Send runtime message" }));
      await screen.findByLabelText("Runtime tool activity");
      await act(async () => { await vi.advanceTimersByTimeAsync(6_000); });
      expect(stateReads).toBe(2);
      await act(async () => { timeout.abort(); });
      expect(screen.queryByText("The request timed out.")).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });
      expect(stateReads).toBe(3);
    } finally {
      timeouts.mockRestore();
      vi.useRealTimers();
    }
  });

  it("cancels the active streamed execution against the exact thread", async () => {
    const streamControl: { current: ReadableStreamDefaultController<Uint8Array> | null } = { current: null };
    const cancelBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path.includes("/runtime/state")) return json({ conversationId: "thread-1", messages: [], memories: [], executions: [] });
      if (path.includes("/runtime/chat/stream")) {
        return new Response(new ReadableStream<Uint8Array>({
          start(controller) {
            streamControl.current = controller;
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "execution", execution })}\n\n`));
          },
        }), { headers: { "content-type": "text/event-stream" } });
      }
      if (path.includes("/runtime/cancel")) {
        cancelBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return json({ cancelled: true, execution: { ...execution, status: "cancelled" } });
      }
      throw new Error(`unexpected fetch ${path}`);
    }));
    render(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" />);
    fireEvent.change(screen.getByLabelText(/Runtime message/), { target: { value: "hello?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send runtime message" }));
    fireEvent.click(await screen.findByRole("button", { name: "Stop generating" }));
    expect(screen.getByLabelText("Current employee activity").textContent).toBe("Working…Stop generating");
    await waitFor(() => expect(cancelBodies).toEqual([{ executionId: "run_1", conversationId: "thread-1" }]));
    streamControl.current?.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "error", error: "Employee execution was cancelled.", execution: { ...execution, status: "cancelled" } })}\n\n`));
    streamControl.current?.close();
    expect(await screen.findByText("Employee execution was cancelled.")).toBeTruthy();
  });

  it("sends the runtime message on Enter", async () => {
    const streamBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path.includes("/runtime/state")) return json({ conversationId: "thread-1", messages: [], memories: [], executions: [] });
      if (path.includes("/runtime/chat/stream")) {
        streamBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return streamResponse([{ type: "done", execution: { ...execution, status: "completed" }, message: assistant, answer: assistant.content }]);
      }
      throw new Error(`unexpected fetch ${path}`);
    }));
    render(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" />);
    fireEvent.change(screen.getByLabelText(/Runtime message/), { target: { value: "hello?" } });
    fireEvent.keyDown(screen.getByLabelText(/Runtime message/), { key: "Enter" });
    await waitFor(() => expect(streamBodies).toEqual([{ conversationId: "thread-1", message: "hello?", mode: "chat" }]));
  });

  it("keeps Shift+Enter, IME-composing Enter, and keyCode 229 Enter out of the send path", async () => {
    const streamCalls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.includes("/runtime/state")) return json({ conversationId: "thread-1", messages: [], memories: [], executions: [] });
      if (path === "/api/employee-tools/approvals") return json({ approvals: [] });
      streamCalls.push(path);
      throw new Error(`unexpected fetch ${path}`);
    }));
    render(<BotRuntimeChat agentId="agent-1" conversationId="thread-1" />);
    const input = screen.getByLabelText(/Runtime message/);
    fireEvent.change(input, { target: { value: "hello?" } });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    expect(await screen.findByText(/Ask a question, draft a plan/)).toBeTruthy();
    expect(streamCalls).toEqual([]);
    expect((input as HTMLTextAreaElement).value).toBe("hello?");
  });
});
