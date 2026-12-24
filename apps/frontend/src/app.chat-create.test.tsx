// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { App } from "./app";
import { preloadAppViews } from "./app-views";
import { writeConversationMode, writeRememberedSessionId } from "./conversation-mode";
import { ONBOARDING_DISMISSED_KEY } from "./employee-setup";

vi.setConfig({ testTimeout: 15_000 });

const mocks = vi.hoisted(() => ({
  agent: { identified: true, readyState: 1, addEventListener: vi.fn(), removeEventListener: vi.fn(), reconnect: vi.fn() },
  chat: { messages: [], status: "ready", setMessages: vi.fn(), sendMessage: vi.fn() },
  tools: { runsById: {}, resetLocalState: vi.fn() },
  router: { history: { replace: (path: string) => window.history.replaceState(null, "", path), push: (path: string) => window.history.pushState(null, "", path) } },
}));
vi.mock("agents/react", () => ({ useAgent: () => mocks.agent, useAgentToolEvents: () => mocks.tools }));
vi.mock("@cloudflare/ai-chat/react", () => ({ useAgentChat: () => mocks.chat }));
vi.mock("@tanstack/react-router", () => ({ useRouter: () => mocks.router }));
vi.mock("./socket-liveness", () => ({ useSocketLiveness: vi.fn() }));
vi.mock("./components/ThemeProvider", () => ({ useTheme: () => ({ resolvedTheme: "light", setTheme: vi.fn() }) }));
vi.mock("./components/FirstRunWizard", () => ({ FirstRunWizard: () => null, ONBOARDING_STORAGE_KEY: "onboarding" }));
vi.mock("./conversation-room-realtime", () => ({
  useConversationRoomRealtime: () => ({ viewerId: "viewer", status: "offline", viewers: [], remoteStream: null, startStream: () => "stream", finishStream: vi.fn() }),
}));

const thread = { id: "11111111-1111-4111-8111-111111111111", name: "Another conversation", agentName: "another-agent", createdAt: 1, updatedAt: 1 };
// Microtask-only responses: real Response.json() bodies resolve through
// happy-dom stream reads that queue behind every other task on a loaded CI
// worker, so the ~25 startup requests of a whole-App render stretched the
// per-test budget. These resolve in microtasks, like FilesView.test.tsx.
const json = (data: unknown) => ({ ok: true, status: 200, headers: new Headers({ "Content-Type": "application/json" }), json: async () => data }) as Response;
beforeAll(preloadAppViews);
beforeEach(() => {
  window.history.replaceState(null, "", "/threads/");
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
  mocks.chat.sendMessage.mockReset();
  vi.stubGlobal("fetch", vi.fn(async (url: RequestInfo | URL, _init?: RequestInit) => {
    const path = String(url);
    if (path === "/api/outputs") return json({ items: [] });
    if (path === "/api/outputs/media-options") return json({ imageModels: [], imageAspectRatios: [], video: { enabled: true, aspectRatios: ["16:9", "9:16"] } });
    if (path === "/api/whoami") return json({ agent: "test-operator", auth: "access" });
    if (path === "/api/sessions") return json({ sessions: [thread], defaultSessionId: "default" });
    if (path === `/api/sessions/${thread.id}/resume`) return json({ session: thread, resumed: true });
    if (path.endsWith("/chat-suggestions")) return json({ suggestions: ["Discuss the agenda"] });
    return json({ workspaces: [], runs: [], approvals: [], decided: [], agents: [], connections: [], computers: [], entries: [] });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

// Composer-scoped queries: a by-role name query computes the accessible name of
// every candidate, and happy-dom recomputes styles for each node it visits.
// Scanning only the composer form instead of the whole App keeps the dozens of
// polled lookups below from dominating the test's CPU time on a loaded worker.
const composer = () => within(screen.getByRole("form", { name: "Chat composer" }));
const waitForComposerReady = () => waitFor(() => {
  const form = composer();
  expect(form.getByRole("button", { name: "Add to message" })).toBeEnabled();
  expect(form.getByRole("textbox", { name: "Message Shiba" })).toBeEnabled();
});
const menu = () => {
  if (!screen.queryByRole("menu", { name: "Add to message" })) fireEvent.click(composer().getByRole("button", { name: "Add to message" }));
  return within(screen.getByRole("menu", { name: "Add to message" }));
};
const choose = (name: string) => fireEvent.click(menu().getByRole("menuitemradio", { name }));
const activeCreate = () => composer().queryByRole("button", { name: /^Turn off Create / })?.getAttribute("aria-label") ?? "";
const edit = async (text: string) => {
  fireEvent.change(composer().getByRole("textbox", { name: "Message Shiba" }), { target: { value: text } });
  await waitFor(() => expect(composer().getByRole("textbox", { name: "Message Shiba" })).toHaveProperty("value", text));
};
const send = async (text: string) => {
  await edit(text);
  const count = mocks.chat.sendMessage.mock.calls.length;
  fireEvent.click(composer().getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(mocks.chat.sendMessage).toHaveBeenCalledTimes(count + 1));
  type OutgoingChatMessage = {
    text?: string;
    parts?: Array<{ type?: string; text?: string }>;
    metadata: Record<string, unknown> & { shibaChatCreate?: string };
  };
  const outgoing = mocks.chat.sendMessage.mock.lastCall?.[0] as OutgoingChatMessage | undefined;
  if (!outgoing) throw new Error("No chat message was sent");
  if (!Array.isArray(outgoing.parts)) return outgoing;
  return {
    text: outgoing.parts.map((part) => (part.type === "text" ? part.text ?? "" : "")).join(""),
    metadata: outgoing.metadata,
  };
};

const metadata = { shibaMode: "chat", shibaRoomViewerId: "viewer" };
const withLookups = { ...metadata, shibaChatTools: ["web_search", "knowledge_search"] };
const turnOnLookups = () => {
  fireEvent.click(menu().getByRole("menuitemcheckbox", { name: "Web" }));
  fireEvent.click(menu().getByRole("menuitemcheckbox", { name: "Knowledge" }));
};

// Each whole-App interaction re-renders the full shell, so these cases stay
// separate: one long sequence of ~40 interactions outgrew the per-test budget
// on a loaded CI worker even though every step is synchronous CPU work.
it("leaves the Create choice out by default and offers one choice per output kind", async () => {
  render(<App />);
  await waitForComposerReady();
  expect(await send("Just chatting")).toEqual({ text: "Just chatting", metadata });
  await waitFor(() => expect(within(menu().getByRole("group", { name: "Create one output, this message only" })).getAllByRole("menuitemradio").map((item) => item.textContent)).toEqual(["Image", "Video", "Report", "Page", "Spreadsheet", "Slides", "Document", "Chart"]));
});

it.each(["image", "video", "report", "page", "spreadsheet", "slides", "document", "chart"])("sends exactly one Create choice (%s) for one message and keeps lookup choices independent", async (choice) => {
  render(<App />);
  await waitForComposerReady();
  turnOnLookups();
  choose(choice.charAt(0).toUpperCase() + choice.slice(1));
  expect(activeCreate()).toBe(`Turn off Create ${choice}`);
  expect(await send("Make this")).toEqual({ text: "Make this", metadata: { ...withLookups, shibaChatCreate: choice } });
  await waitFor(() => expect(activeCreate()).toBe(""));
  expect(await send("Continue")).toEqual({ text: "Continue", metadata: withLookups });
});

it("turns a Create choice off when it is chosen again and keeps lookup choices", async () => {
  render(<App />);
  await waitForComposerReady();
  turnOnLookups();
  choose("Page");
  choose("Page");
  expect(activeCreate()).toBe("");
  expect(await send("Changed my mind")).toEqual({ text: "Changed my mind", metadata: withLookups });
});

it("drops the unsent grant when clearing a draft or reviewing it as Work", async () => {
  render(<App />);
  await waitForComposerReady();
  await edit("First draft");
  choose("Report");
  expect(activeCreate()).toBe("Turn off Create report");
  await edit("");
  expect(activeCreate()).toBe("");
  choose("Report");
  fireEvent.click(await screen.findByRole("button", { name: "Discuss the agenda" }));
  expect(activeCreate()).toBe("");
  await edit("Next draft");
  choose("Image");
  expect(activeCreate()).toBe("Turn off Create image");
  fireEvent.click(screen.getByRole("button", { name: "Turn into task" }));
  expect(screen.queryByRole("button", { name: /^Turn off Create / })).toBeNull();
  expect(screen.queryByRole("group", { name: "Create one output, this message only" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Back to chat" }));
  await waitForComposerReady();
  expect(activeCreate()).toBe("");
  expect(mocks.chat.sendMessage).not.toHaveBeenCalled();
  expect((await send("Next draft")).metadata).not.toHaveProperty("shibaChatCreate");
});

it("keeps the choice with a rejected draft and consumes it on the successful retry", async () => {
  render(<App />);
  await waitForComposerReady();
  const draft = "Make a report";
  await edit(draft);
  choose("Report");
  let reject!: (error: Error) => void;
  mocks.chat.sendMessage.mockImplementationOnce(() => new Promise((_resolve, failure) => { reject = failure; }));
  fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
  await waitFor(() => expect(menu().getByRole("menuitemradio", { name: "Report" }).getAttribute("aria-disabled")).toBe("true"));
  await act(async () => reject(new Error("Disconnected")));
  expect(screen.getByRole("textbox", { name: "Message Shiba" })).toHaveProperty("value", draft);
  expect(activeCreate()).toBe("Turn off Create report");
  expect(mocks.chat.sendMessage.mock.lastCall?.[0].metadata.shibaChatCreate).toBe("report");
  expect((await send(draft)).metadata.shibaChatCreate).toBe("report");
  await waitFor(() => expect(activeCreate()).toBe(""));
});

it("does not take an unsent Create choice into another conversation", async () => {
  render(<App />);
  await waitForComposerReady();
  await edit("Keep this draft");
  choose("Video");
  fireEvent.click(await screen.findByRole("button", { name: /Another conversation/ }));
  await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(thread.id));
  await waitForComposerReady();
  expect(activeCreate()).toBe("");
  expect((await send("Different conversation")).metadata).not.toHaveProperty("shibaChatCreate");
});

it("hands off an unsent Video draft to the remembered thread and opts in only when sent", async () => {
  window.history.replaceState(null, "", "/outputs/");
  writeRememberedSessionId(thread.id);
  writeConversationMode(thread.id, "work");
  const outputs = render(<App />);
  const link = await screen.findByRole<HTMLAnchorElement>("link", { name: "Create in Chat" });
  fireEvent.change(screen.getByLabelText("Video shape"), { target: { value: "9:16" } });
  const href = link.getAttribute("href");
  expect(href).toBeTruthy();
  outputs.unmount();

  window.history.pushState(null, "", href);
  render(<App />);
  await waitFor(() => expect(activeCreate()).toBe("Turn off Create video"));
  expect(new URLSearchParams(window.location.search).get("session")).toBe(thread.id);
  expect(new URLSearchParams(window.location.search).has("create")).toBe(false);
  expect(new URLSearchParams(window.location.search).has("prompt")).toBe(false);
  expect(screen.getByRole("textbox", { name: "Message Shiba" })).toHaveProperty("value", "Create a 9:16 video of ");
  expect(mocks.chat.sendMessage).not.toHaveBeenCalled();
  expect(vi.mocked(fetch).mock.calls.some(([url, init]) =>
    init?.method === "POST" && /chat-suggestions|\/api\/(runs|approvals|outputs)/.test(String(url)))).toBe(false);

  const text = "Create a 9:16 video of a paper boat";
  expect(await send(text)).toEqual({ text, metadata: { shibaMode: "chat", shibaRoomViewerId: "viewer", shibaChatCreate: "video" } });
  await waitFor(() => expect(activeCreate()).toBe(""));
  expect((await send("Continue")).metadata).not.toHaveProperty("shibaChatCreate");
});

it("focuses the task composer from chat when its code arrives after the click", async () => {
  let arrive!: () => void;
  const code = new Promise<void>((resolve) => { arrive = resolve; });
  vi.resetModules();
  vi.doMock("./components/TaskComposer", async (importOriginal) => { await code; return importOriginal(); });
  try {
    const { App: ColdApp } = await import("./app");
    render(<ColdApp />);
    await waitForComposerReady();
    await edit("Next draft");
    fireEvent.click(composer().getByRole("button", { name: "Turn into task" }));
    // The chat stays usable until the task composer can take the focus.
    expect(composer().getByRole("textbox", { name: "Message Shiba" })).toHaveProperty("value", "Next draft");
    arrive();
    const field = await waitFor(() => {
      const input = screen.getByTestId("task-composer").querySelector("textarea");
      expect(input).not.toBeNull();
      expect(document.activeElement).toBe(input);
      return input;
    });
    expect(field?.value).toBe("Next draft");
  } finally {
    vi.doUnmock("./components/TaskComposer");
  }
});
