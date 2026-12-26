// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode, Suspense, type ComponentProps } from "react";
import { Toaster } from "sonner";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./app";
import { preloadAppViews } from "./app-views";
import { fetchSharedGet } from "./live-status";
import { deriveOnboardingStatus, storedApprovalInputHash } from "@shiba/shared";
import type { FirstRunProgressSnapshot } from "./onboarding-progress-client";
import { takeLibraryTarget } from "./components/knowledge/library-open-intent";
import { EMPTY_ONBOARDING_DRAFT, type OnboardingDraft } from "./onboarding-draft";
import { readChecklist, writeChecklist } from "./onboarding-checklist";
import { ONBOARDING_DISMISSED_KEY } from "./employee-setup";
import { rememberLastEmployee } from "./last-employee";
import { teamStartKey } from "./team-start-saved";
import { EMPLOYEE_TEMPLATES } from "./employee-templates";
import { writeConversationMode } from "./conversation-mode";
import { composerDraftScope, readDraft, readSubmittedDraft, writeDraft, writeSubmittedDraft, setSavedLibraryActor } from "./saved";
import { chatSuggestionsUrl } from "./components/ChatSuggestions";

const mocks = vi.hoisted(() => ({
  suspension: null as Promise<void> | null,
  agent: { name: undefined as string | undefined, identified: true, readyState: 1, connectionError: null, addEventListener: vi.fn(), removeEventListener: vi.fn(), reconnect: vi.fn() },
  chat: { messages: [] as unknown[], status: "ready", isStreaming: false, isRecovering: false, setMessages: vi.fn(), sendMessage: vi.fn(), clearHistory: vi.fn(), stop: vi.fn(), regenerate: vi.fn() },
  agentName: undefined as string | undefined,
  socketAgentName: undefined as string | undefined,
  onIdentityChange: undefined as (() => void) | undefined,
  onStateUpdate: undefined as (() => void) | undefined,
  workspaceEvents: undefined as undefined | import("./state/workspace-events").UseWorkspaceEventsOptions,
  tools: { runsById: {} as Record<string, unknown>, resetLocalState: vi.fn() },
  onToolEvents: null as (() => void) | null,
  router: { history: { replace: (path: string) => window.history.replaceState(null, "", path), push: (path: string) => window.history.pushState(null, "", path), flush: () => {} } },
}));
vi.mock("agents/react", () => ({
  useAgent: (options?: { name?: string; onIdentityChange?: () => void; onStateUpdate?: () => void }) => {
    if (mocks.suspension) throw mocks.suspension;
    mocks.agentName = options?.name;
    mocks.agent.name = mocks.socketAgentName;
    mocks.onIdentityChange = options?.onIdentityChange;
    mocks.onStateUpdate = options?.onStateUpdate;
    return mocks.agent;
  },
  useAgentToolEvents: () => { mocks.onToolEvents?.(); return mocks.tools; },
}));
vi.mock("@cloudflare/ai-chat/react", () => ({ useAgentChat: () => mocks.chat }));
vi.mock("./conversation-room-realtime", () => ({
  useConversationRoomRealtime: () => ({
    viewerId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    status: "offline",
    viewers: [],
    remoteStream: null,
    startStream: () => "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    finishStream: vi.fn(),
  }),
}));
vi.mock("@tanstack/react-router", () => ({ useRouter: () => mocks.router }));
vi.mock("./state/workspace-events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./state/workspace-events")>();
  return {
    ...actual,
    useWorkspaceEvents: (options: Parameters<typeof actual.useWorkspaceEvents>[0]) => {
      if (String(options.onEvent).includes("ask_user.")) mocks.workspaceEvents = options;
      return actual.useWorkspaceEvents(options);
    },
  };
});
vi.mock("./socket-liveness", () => ({ useSocketLiveness: vi.fn() }));
vi.mock("./auth-client", () => ({ authClient: { signOut: vi.fn() } }));
vi.mock("./components/FirstRunWizard", () => ({ FirstRunWizard: () => null, ONBOARDING_STORAGE_KEY: "onboarding" }));
vi.mock("./components/knowledge/NotesEditor", () => ({ NotesEditor: () => null }));
vi.mock("./components/ThemeProvider", () => ({ useTheme: () => ({ resolvedTheme: "light", setTheme: vi.fn() }) }));
vi.mock("./components/InboxTab", () => ({ InboxTab: () => <div data-testid="private-mailbox">PRIVATE-MAILBOX-CONTENT</div> }));
vi.mock("./components/TaskComposer", () => ({ TaskComposer: ({
  task, onTaskChange, onSubmit, draft, onDraftChange, isSubmitting, onAttachFiles,
}: ComponentProps<typeof import("./components/TaskComposer").TaskComposer>) => <form data-testid="task-composer" onSubmit={onSubmit}>
  <textarea data-composer-input aria-label="Task draft" value={task} onChange={(event) => onTaskChange(event.target.value)} />
  <button type="button" onClick={() => onDraftChange({ executionTargetKind: "artifact-workspace", artifactDeliverables: "" })}>Use automatic workspace</button>
  <button type="button" onClick={() => onDraftChange({ runTarget: "local" })}>Use local computer</button>
  <button type="button" onClick={() => onDraftChange({ runSetup: true })}>Enable repo setup</button>
  <button type="button" onClick={() => onDraftChange({ envVars: [{ name: "FIXTURE_KEY", value: "fixture-value" }] })}>Add environment variable</button>
  <button type="button" onClick={() => onAttachFiles?.([new File(["fixture-bytes"], "notes.txt", { type: "text/plain" })])}>Attach fixture file</button>
  <output data-testid="selected-runtime">{draft.runTarget}</output>
  <output data-testid="selected-harness">{draft.harness}</output>
  <button type="button" onClick={() => onDraftChange({ harness: "claude-code" })}>Choose Claude API</button>
  <button type="submit" disabled={isSubmitting}>Queue fixture task</button>
</form> }));
vi.mock("./components/ChatMessageComposer", () => ({ ChatMessageComposer: ({
  value, onChange, onPrepareWork, onSubmit, onStop, lookups, onToggleLookup, streaming, queue, busy,
  attachments, onAttachFiles, onRemoveAttachment,
}: ComponentProps<typeof import("./components/ChatMessageComposer").ChatMessageComposer>) => {
  // Mirrors the real composer's streaming-time contract so app-level wiring
  // (enqueue, drain, pause) is exercised here; the component's own rendering
  // and key handling are covered in ChatMessageComposer.test.tsx.
  const enqueue = () => {
    if (!queue || !value.trim()) return false;
    queue.onEnqueue(value.trim());
    onChange("");
    return true;
  };
  return (
    <form data-testid="chat-composer" onSubmit={(event) => {
      if (streaming) { event.preventDefault(); enqueue(); return; }
      onSubmit(event);
    }}>
      {queue && queue.items.length > 0 ? (
        <div role="group" aria-label="Queued messages">
          <span>{queue.items.length} queued</span>
          {queue.items.map((item) => <span key={item.id}>{item.text}</span>)}
        </div>
      ) : null}
      <textarea data-composer-input aria-label="Task draft" value={value} disabled={busy && !streaming} onChange={(event) => onChange(event.target.value)} onKeyDown={(event) => {
        if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          if (streaming) { enqueue(); return; }
          if (value.trim()) event.currentTarget.closest("form")?.requestSubmit();
        }
      }} />
      {onAttachFiles ? <button type="button" onClick={() => onAttachFiles([new File(["fixture-bytes"], "notes.txt", { type: "text/plain" })])}>Attach chat fixture file</button> : null}
      {attachments?.map((file) => (
        <span key={file.name}>
          {file.name}
          {onRemoveAttachment ? <button type="button" onClick={() => onRemoveAttachment(file.name)}>Remove {file.name}</button> : null}
        </span>
      ))}
      {onPrepareWork ? <button type="button" onClick={onPrepareWork}>Turn into task</button> : null}
      <button type="button" onClick={onStop}>Stop response</button>
      {lookups?.filter((lookup) => lookup.id === "browser").map((lookup) => (
        <button key={lookup.id} type="button" aria-pressed={lookup.on} onClick={() => onToggleLookup?.(lookup.id)}>Toggle fixture browser</button>
      ))}
    </form>
  );
} }));

beforeAll(preloadAppViews);
beforeEach(() => {
  window.history.replaceState(null, "", "/work/");
  mocks.agent.reconnect.mockClear();
  mocks.chat.sendMessage.mockReset();
  mocks.socketAgentName = undefined;
  mocks.suspension = null;
  setSavedLibraryActor("test-operator");
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
    const path = String(url);
    if (path === "/api/whoami") return Response.json({ agent: "test-operator", auth: "access" });
    if (path === "/api/sessions" && options?.method === "POST") return Response.json({ session: { id: "new-thread", name: "New thread", agentName: "new-agent", updatedAt: 1 } });
    return Response.json({ workspaces: [], sessions: [], runs: [], approvals: [], decided: [], agents: [], connections: [], computers: [], entries: [], endpoints: [] });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/"); });

/**
 * The Threads panel groups threads under their employee. A row holding the open thread is
 * expanded; any other stays collapsed until its Expand control is used, as a person would.
 */
/** The explicit Open details control for an employee, not the Pin, New thread or Expand controls beside it. */
const employeeRowName = (employee: string) => (name: string) => name.includes(employee) && !/^(Pin|Unpin|New chat|Expand|Collapse|Show|Open)\b/.test(name);

/** The bar of main pages is drawn only below the width where the computer menu shows. */
const showPhoneScreen = () => vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width"), addEventListener: vi.fn(), removeEventListener: vi.fn() }));
/** Alt+number: 2 opens the chats and 3 opens all tasks, from any page. */
const pressArea = (digit: number) => fireEvent.keyDown(window, { key: String(digit), code: `Digit${digit}`, altKey: true });
const openPhoneMenu = async () => fireEvent.click(within(await screen.findByRole("navigation", { name: "Main pages" })).getByRole("button", { name: "More" }));

const sentMessageText = (message: unknown): string | undefined => {
  const value = message as { text?: unknown; parts?: unknown };
  if (typeof value.text === "string") return value.text;
  if (!Array.isArray(value.parts)) return undefined;
  return value.parts.map((part) => {
    const item = part as { type?: unknown; text?: unknown };
    return item.type === "text" && typeof item.text === "string" ? item.text : "";
  }).join("");
};
const chatPayloadWithText = (text: string) => expect.objectContaining({
  parts: expect.arrayContaining([expect.objectContaining({ type: "text", text })]),
});

const chatComposerDraft = () => within(screen.getByTestId("chat-composer")).getByRole<HTMLTextAreaElement>("textbox", { name: "Task draft" });

const findEditableChatDraft = () => waitFor(() => {
  const draft = chatComposerDraft();
  expect(draft).toBeEnabled();
  return draft;
});

async function editChatDraft(text: string) {
  fireEvent.change(chatComposerDraft(), { target: { value: text } });
  await waitFor(() => expect(chatComposerDraft().value).toBe(text));
}

async function sendChatMessage(text: string) {
  await findEditableChatDraft();
  await editChatDraft(text);
  const calls = mocks.chat.sendMessage.mock.calls.length;
  fireEvent.submit(screen.getByTestId("chat-composer"));
  await waitFor(() => expect(mocks.chat.sendMessage).toHaveBeenCalledTimes(calls + 1));
}

async function openSidebarThread(thread: RegExp, employee: string) {
  if (screen.queryAllByRole("button", { name: thread }).length === 0) {
    fireEvent.click(await screen.findByRole("button", { name: `Show ${employee} threads` }));
  }
  fireEvent.click(await screen.findByRole("button", { name: thread }));
}

/** The account menu keeps its own Settings item. */
async function openSettingsFromAccountMenu() {
  const rail = screen.getByRole("complementary", { name: "Primary Left Rail" });
  const account = within(rail).getByRole("button", { name: /· workspace$|^Workspace profile$/ });
  account.focus();
  await act(async () => { fireEvent.keyDown(account, { key: "ArrowDown" }); });
  await act(async () => { fireEvent.click(screen.getByRole("menuitem", { name: "Settings" })); });
}

describe("session bootstrap", () => {
  it("reuses the pre-hydration whoami request instead of starting a second one", async () => {
    (globalThis as { __shibaWhoamiBootstrap?: unknown }).__shibaWhoamiBootstrap = {
      createdAt: Date.now(),
      promise: Promise.resolve(Response.json({ agent: "test-operator", auth: "access" })),
    };
    render(<App />);
    await screen.findByRole("group", { name: "Work views" });
    const whoamiCalls = vi.mocked(fetch).mock.calls.filter(([url]) => String(url) === "/api/whoami");
    expect(whoamiCalls).toHaveLength(0);
  });

  describe("early reads", () => {
    const actor = "owner@example.com";
    const id = `ws_${"a".repeat(24)}`;
    const directory = () => Response.json({ workspaces: [{ workspaceId: id, name: "Early team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role: "owner", version: 1, joinedAt: 1 } }] });
    const employees = (name: string) => Response.json({ agents: [{ id: "agent-1", slug: "ana", version: 1, config: { name, instructions: "Help", harness: "opencode" } }] });
    /** The page script asked for the session and for `reads` before the app loaded. */
    const page = (reads: Record<string, Response>, whoami: Promise<Response> = Promise.resolve(Response.json({ agent: actor, auth: "access" }))) => {
      whoami.catch(() => {});
      const promises = Object.fromEntries(Object.entries(reads).map(([path, response]) => [path, Promise.resolve(response)]));
      Object.assign(globalThis, {
        __shibaWhoamiBootstrap: { createdAt: Date.now(), promise: whoami },
        __shibaEarlyReads: { createdAt: Date.now(), account: actor, reads: promises },
      });
    };
    const answers = (paths: Record<string, () => Response | Promise<Response>>) => {
      const originalFetch = fetch;
      vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => paths[String(url)]?.() ?? originalFetch(url, options)));
    };
    const asked = (path: string) => vi.mocked(fetch).mock.calls.filter(([url]) => String(url) === path).length;
    beforeEach(() => {
      localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
      window.history.replaceState(null, "", "/employees/");
    });

    it("opens the last team from the early answers, without a second request and without a wait for the first-run seed", async () => {
      localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, id);
      page({ "/api/workspaces": directory(), [`/api/custom-agents@${id}`]: employees("Early Ana") });
      let finishSeed!: (response: Response) => void;
      answers({ "/api/first-run-seed": () => new Promise<Response>((resolve) => { finishSeed = resolve; }) });
      render(<App />);
      expect((await screen.findAllByText("Early Ana")).length).toBeGreaterThan(0);
      expect([asked("/api/whoami"), asked("/api/workspaces"), asked("/api/first-run-seed")]).toEqual([0, 0, 1]);
      expect(localStorage.getItem("shiba:signed-in-account")).toBe(actor);
      await act(async () => { finishSeed(Response.json({ workspaceId: id, createdWorkspace: false, createdAgents: [] })); });
    });

    it.each([
      ["the session check names another account", "other@example.com", () => Promise.resolve(Response.json({ agent: "other@example.com", auth: "access" }))],
      ["the early session check fails and is sent again", actor, () => Promise.reject(new TypeError("offline"))],
    ])("shows no early answer when %s", async (_name, account, whoami) => {
      localStorage.setItem(`shiba:personal-workspace:${encodeURIComponent(account)}`, "1");
      page({ "/api/workspaces": directory(), "/api/custom-agents": employees("Early Ana") }, whoami());
      answers({
        "/api/whoami": () => Response.json({ agent: account, auth: "access" }),
        "/api/custom-agents": () => employees("Own Olga"),
      });
      render(<App />);
      expect((await screen.findAllByText("Own Olga")).length).toBeGreaterThan(0);
      expect(screen.queryByText("Early Ana")).toBeNull();
      expect(asked("/api/workspaces")).toBeGreaterThan(0);
    });

    it("reads the employees again when the first-run seed added some after the early read left", async () => {
      localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, id);
      let arrive!: (response: Response) => void;
      page({ [`/api/custom-agents@${id}`]: employees("Early Ana") });
      answers({
        "/api/workspaces": () => new Promise<Response>((resolve) => { arrive = resolve; }),
        "/api/first-run-seed": () => Response.json({ workspaceId: id, createdWorkspace: false, createdAgents: ["ana"] }),
        "/api/custom-agents": () => employees("Seeded Sam"),
      });
      render(<App />);
      await waitFor(() => expect(sessionStorage.getItem(`shiba:first-run-seed:${encodeURIComponent(actor)}`)).toBe("1"));
      await act(async () => { arrive(directory()); });
      expect((await screen.findAllByText("Seeded Sam")).length).toBeGreaterThan(0);
      expect(screen.queryByText("Early Ana")).toBeNull();
    });
  });
});

describe("legacy shell URL preservation", () => {
  it("keeps callback query values and fragments while normalizing a legacy Settings link", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/app/?tab=settings&oauth_return=keep&section=account#callback-state");
    render(<App />);
    await screen.findByRole("button", { name: "Back to app" });
    await waitFor(() => expect(window.location.pathname).toBe("/settings/"));
    const params = new URLSearchParams(window.location.search);
    expect(params.get("oauth_return")).toBe("keep");
    expect(params.get("section")).toBe("account");
    expect(window.location.hash).toBe("#callback-state");
  });
});

describe("requests for access", () => {
  it("opens the request form for a signed-out person who follows its link", async () => {
    window.history.replaceState(null, "", "/app/?access=request");
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request) => String(url) === "/api/whoami"
      ? Response.json({ code: "better_auth" }, { status: 401 }) : Response.json({ ownerExists: true, requiresToken: false, requiresOwnerEmail: false, locked: false })));
    render(<App />);
    await screen.findByRole("heading", { name: "Ask for access" });
    expect(screen.getByLabelText("Company name")).toBeInTheDocument();
  });

  it("shows the waiting requests on the personal Home", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/dashboard/");
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/whoami") return Response.json({ agent: "owner@example.com", auth: "better-auth" });
      if (String(url) === "/api/access-requests") return Response.json({ more: false, requests: [{ id: "acr_1", email: "ana@acme.test", name: null, company: "Acme", note: null, createdAt: 1, invitedAt: null }] });
      return originalFetch(url, options);
    }));
    render(<App />);
    await screen.findByRole("heading", { name: "Requests for access" });
    expect(screen.getByRole("button", { name: "Invite ana@acme.test" })).toBeInTheDocument();
  });
});

describe("app employee onboarding", () => {
  it("lets navigation leave an invalid room link without switching workspaces", async () => {
    const workspaceId = `ws_${"a".repeat(24)}`;
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", `/threads/?workspace=${workspaceId}&room=invalid`);
    render(<App />);

    await screen.findByRole("heading", { name: "Workspace access could not be verified" });
    await openSettingsFromAccountMenu();

    await waitFor(() => expect(window.location.pathname).toBe("/settings/"));
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.has("workspace")).toBe(false);
      expect(params.has("room")).toBe(false);
    });
    expect(screen.queryByRole("button", { name: "Switch to personal workspace" })).toBeNull();
  });

  it("shows on first run, skips, and persists dismissal across remounts", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Set up your AI employees" });
    fireEvent.click(screen.getByRole("button", { name: "Skip for now" }));
    expect(localStorage.getItem(ONBOARDING_DISMISSED_KEY)).toBe("true");
    expect(screen.queryByRole("heading", { name: "Set up your AI employees" })).toBeNull();
    cleanup();
    render(<App />);
    await screen.findByRole("group", { name: "Work views" });
    expect(screen.queryByRole("heading", { name: "Set up your AI employees" })).toBeNull();
  });

  it("retains setup busy UI and reports thread failure, then retries from the sidebar without recreating the agent", async () => {
    const originalFetch = fetch;
    const template = EMPLOYEE_TEMPLATES.find((item) => item.id === "research")!;
    const profile = { id: "research-agent", slug: template.slug, version: 1, config: { ...template.config, harness: "opencode" } };
    let created = false;
    let finish!: (response: Response) => void;
    const createSession = vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; }));
    const createProfile = vi.fn(() => { created = true; return Response.json({ agent: profile }); });
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/custom-agents") return options?.method === "POST" ? createProfile() : Response.json({ agents: created ? [profile] : [] });
      if (String(url) === "/api/sessions" && options?.method === "POST") return createSession();
      return originalFetch(url, options);
    }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /Research Produce/ }));
    await waitFor(() => expect(createSession).toHaveBeenCalledOnce());
    expect((screen.getByRole("button", { name: /Setting up research/ }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => finish(Response.json({}, { status: 503 })));
    expect((await screen.findByText(/Agent created. Start a new chat from its row/)).textContent).toContain("503");
    expect(screen.queryByRole("heading", { name: "Set up your AI employees" })).toBeNull();
    let retry = await screen.findByRole("button", { name: "New chat with Research bot" });
    fireEvent.click(retry);
    fireEvent.click(retry);
    pressArea(2);
    fireEvent.click((await screen.findAllByRole("button", { name: "New chat" }))[0]!);
    await waitFor(() => expect(createSession).toHaveBeenCalledTimes(2));
    await act(async () => finish(Response.json({}, { status: 503 })));
    await screen.findByText(/Could not create an employee thread/);
    retry = await screen.findByRole("button", { name: "New chat with Research bot" });
    fireEvent.click(retry);
    await waitFor(() => expect(createSession).toHaveBeenCalledTimes(3));
    await act(async () => finish(Response.json({ session: { id: "retry-thread", name: "Research bot", agentName: "research-chat", updatedAt: 1, metadata: { customAgentId: profile.id } } })));
    expect(createProfile).toHaveBeenCalledOnce();
    expect(await screen.findByRole("button", { name: "Rename thread" })).toBeTruthy();
  });

  it("creates the selected employee then opens a fresh agent-tagged thread without sending a prompt", async () => {
    const originalFetch = fetch;
    const template = EMPLOYEE_TEMPLATES.find((item) => item.id === "research")!;
    const profile = { id: "research-agent", slug: template.slug, version: 1, config: { ...template.config, harness: "opencode" } };
    let created = false;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/custom-agents") {
        if (options?.method === "POST") { created = true; return Response.json({ agent: profile }); }
        return Response.json({ agents: created ? [profile] : [] });
      }
      if (String(url) === "/api/sessions" && options?.method === "POST") return Response.json({ session: { id: "research-thread", name: profile.config.name, agentName: "research-chat", updatedAt: 1, metadata: { customAgentId: profile.id } } });
      return originalFetch(url, options);
    }));
    render(<App />);
    await screen.findByRole("heading", { name: "Set up your AI employees" });
    fireEvent.click(screen.getByRole("button", { name: /Research Produce/ }));
    await screen.findAllByRole("heading", { name: "Research bot" });
    expect(fetch).toHaveBeenCalledWith("/api/sessions", expect.objectContaining({ method: "POST", body: JSON.stringify({ name: "Research bot", metadata: { customAgentId: "research-agent" } }) }));
    await waitFor(() => expect(window.location.pathname).toBe("/threads/"));
    expect(localStorage.getItem(ONBOARDING_DISMISSED_KEY)).toBe("true");
    expect(mocks.chat.sendMessage).not.toHaveBeenCalled();
  });
});

describe("app Work and Threads routing", () => {
  it("lands on the default employee's newest thread and keeps the roster one click away", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/");
    const originalFetch = fetch;
    const employee = {
      id: "employee-1",
      slug: "finance-auditor",
      version: 1,
      config: { name: "Finance Auditor", instructions: "Review supplied records.", harness: "opencode", roleTemplateId: "finance" },
    };
    const threads = [
      { id: "thread-old", name: "Older plan", agentName: "web:test-operator:thread-old", updatedAt: 100 },
      { id: "thread-new", name: "Weekly plan", agentName: "web:test-operator:thread-new", updatedAt: 200 },
      { id: "thread-budget", name: "Budget review", agentName: "web:test-operator:thread-budget", updatedAt: 300, metadata: { customAgentId: employee.id } },
    ];
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path.startsWith("/api/custom-agents")) return Response.json({ agents: [employee] });
      if (path === "/api/sessions" && options?.method !== "POST") return Response.json({ sessions: threads });
      if (path.endsWith("/resume")) return Response.json({});
      return originalFetch(url, options);
    }));
    render(<App />);

    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/sessions/thread-new/resume", { method: "POST" }));
    expect(fetch).not.toHaveBeenCalledWith("/api/sessions/thread-budget/resume", expect.anything());
    expect(screen.queryByRole("heading", { level: 1, name: "Agents" })).toBeNull();

    fireEvent.click(await screen.findByRole("button", { name: "All agents" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Agents" })).toBeTruthy();
  });

  it("opens the roster at a clean address after a sign-in at the bare address", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/app/?access=request");
    render(<App signedInHere />);
    expect(await screen.findByRole("heading", { level: 1, name: "Agents" })).toBeTruthy();
    expect(window.location.pathname + window.location.search).toBe("/custom-agents/");
  });

  /** One employee-less thread, newest first on the landing, with the answer to its resume. */
  const stubLandingThread = (resume: () => Promise<Response>) => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/");
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/sessions" && options?.method !== "POST") return Response.json({ sessions: [{ id: "thread-new", name: "Weekly plan", agentName: "web:test-operator:thread-new", updatedAt: 200 }] });
      if (path === "/api/sessions/thread-new/resume") return resume();
      return originalFetch(url, options);
    }));
  };

  it("shows the landing thread and reads its history while the resume still runs", async () => {
    stubLandingThread(() => new Promise<Response>(() => {}));
    render(<App />);
    expect(await screen.findByRole("button", { name: "Rename thread" })).toBeTruthy();
    const taskReads = () => vi.mocked(fetch).mock.calls.map(([url]) => String(url)).filter((path) => path.startsWith("/api/tasks"));
    await waitFor(() => expect(taskReads()).toEqual(["/api/tasks?session=thread-new&refresh=0"]));
  });

  it("replaces the landing thread with its own message when the resume says that it is gone", async () => {
    stubLandingThread(async () => Response.json({ error: "Session not found." }, { status: 404 }));
    render(<App />);
    expect(await screen.findByText(/That thread was removed from this workspace/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Rename thread" })).toBeNull();
  });

  it("lands a team member on Home without a read for the shared rooms", async () => {
    const id = `ws_${"b".repeat(24)}`;
    const actor = "owner@example.com";
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/");
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/whoami") return Response.json({ agent: actor, auth: "access" });
      if (path === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role: "owner", version: 1, joinedAt: 1 } }] });
      return originalFetch(url, options);
    }));
    render(<App />);
    await waitFor(() => expect(window.location.pathname).toBe("/home/"));
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).endsWith("/work"))).toBe(true));
    const paths = vi.mocked(fetch).mock.calls.map(([url]) => String(url));
    expect(paths.filter((path) => path.startsWith("/api/collaboration/"))).toEqual([]);
    expect(paths.filter((path) => path === "/api/custom-agents")).toHaveLength(1);
    expect(paths).not.toContain("/api/model-config");
    expect(paths).not.toContain("/api/custom-endpoints");
  });

  describe("a team from the website", () => {
    const actor = "owner@example.com";
    const first = `ws_${"b".repeat(24)}`;
    const second = `ws_${"c".repeat(24)}`;
    /** Opens the link of "Use this team" as a signed-in person with these roles, one for each workspace. */
    const follow = (roles: Record<string, "owner" | "member">) => {
      localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
      window.history.replaceState(null, "", "/app/?access=request&team=agencies");
      const originalFetch = fetch;
      vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
        const path = String(url);
        if (path === "/api/whoami") return Response.json({ agent: actor, auth: "better-auth" });
        if (path === "/api/workspaces") return Response.json({ workspaces: Object.entries(roles).map(([id, role]) => ({ workspaceId: id, name: id === first ? "Design team" : "Sales team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role, version: 1, joinedAt: 1 } })) });
        if (path.endsWith("/start")) return Response.json({ start: { aiReady: false, firstResult: false, appConnected: false, hasEmployee: false, employeeAnswered: false, invited: false, managers: [actor], guidance: { instructions: false, voice: false }, starterEmployees: {}, business: null } });
        return originalFetch(url, options);
      }));
      render(<App />);
    };

    it("opens the setup with that team, also when the person used the personal workspace last", async () => {
      localStorage.setItem(`shiba:personal-workspace:${encodeURIComponent(actor)}`, "1");
      follow({ [first]: "owner" });
      await screen.findByText(/^You chose “Agency or studio” on the website/);
      screen.getByRole("heading", { name: "Set up Design team" });
      expect(window.location.pathname + window.location.search).toBe("/home/");
    });

    it("opens it in a workspace that the person manages", async () => {
      follow({ [first]: "member", [second]: "owner" });
      await screen.findByText(/^You chose “Agency or studio” on the website/);
      screen.getByRole("heading", { name: "Set up Sales team" });
    });

    it("tells a member who can add the team", async () => {
      render(<Toaster />);
      follow({ [first]: "member" });
      await screen.findByText("Only an owner or admin can add the team “Agency or studio”. Send them the link that you followed.");
      expect(localStorage.getItem("shiba:linked-team")).toBeNull();
    });
  });

  it("keeps the roster open when a landing thread resume finishes after navigation", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/");
    const originalFetch = fetch;
    const threads = [
      { id: "thread-new", name: "Weekly plan", agentName: "web:test-operator:thread-new", updatedAt: 200 },
    ];
    let finishResume!: () => void;
    const resume = new Promise<Response>((resolve) => {
      finishResume = () => resolve(Response.json({}));
    });
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path.startsWith("/api/custom-agents")) return Response.json({ agents: [] });
      if (path === "/api/sessions" && options?.method !== "POST") return Response.json({ sessions: threads });
      if (path === "/api/sessions/thread-new/resume") return resume;
      return originalFetch(url, options);
    }));
    render(<App />);

    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/sessions/thread-new/resume", { method: "POST" }));
    fireEvent.click(await screen.findByRole("button", { name: "All agents" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Agents" })).toBeTruthy();
    await act(async () => finishResume());
    expect(await screen.findByRole("heading", { level: 1, name: "Agents" })).toBeTruthy();
    expect(window.location.pathname).toBe("/custom-agents/");
  });

  it("auto-selects the organization workspace and opens MCP in that scope", async () => {
    const id = `ws_${"a".repeat(24)}`;
    const actor = "owner@example.com";
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/agents/");
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/whoami") return Response.json({ agent: actor, auth: "access" });
      if (path === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role: "owner", version: 1, joinedAt: 1 } }] });
      if (path === "/api/agents") return Response.json({ agents: [], principals: [] });
      if (path === "/api/model-config") return Response.json({ connections: [], connectionOrder: [], policy: { version: 1, models: {}, updatedAt: 1 }, purposes: [] });
      if (path === "/api/v1/mcp/servers") return Response.json({ servers: [] });
      return originalFetch(url, options);
    }));
    render(<App />);
    expect(await screen.findByText("Bring Shiba to your tools.")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Open this feature in your personal workspace" })).toBeNull();
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([url, options]) =>
      String(url) === "/api/agents" && new Headers(options?.headers).get("X-Shiba-Workspace") === id,
    )).toBe(true));
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([url, options]) =>
      String(url) === "/api/v1/mcp/servers" && new Headers(options?.headers).get("X-Shiba-Workspace") === id,
    )).toBe(true));
    const agentReads = vi.mocked(fetch).mock.calls.filter(([url]) => String(url) === "/api/agents");
    expect(agentReads.length).toBeGreaterThan(0);
    expect(agentReads.every(([, options]) => new Headers(options?.headers).get("X-Shiba-Workspace") === id)).toBe(true);
  });

  it("shows the same workspace, area and item breadcrumb above a view that has no header of its own", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/remote/");
    render(<App />);
    const crumbs = await screen.findByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumbs).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Personal", "Settings", "Remote Access"]);
    expect(within(crumbs).getByText("Remote Access").getAttribute("aria-current")).toBe("page");
  });

  it("highlights the menu area whose side panel is showing", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/collaboration/");
    render(<App />);
    await screen.findByRole("complementary", { name: "Chats" });
    const rail = within(screen.getByRole("navigation", { name: "Workspace areas" }));
    expect(rail.getByRole("button", { name: "Agents" }).getAttribute("aria-current")).toBe("true");
    expect(rail.getByRole("button", { name: "Library" }).getAttribute("aria-current")).toBeNull();
  });

  it("keeps the roster at its own address instead of landing on a conversation", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/custom-agents/");
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path.startsWith("/api/custom-agents")) return Response.json({ agents: [] });
      if (path === "/api/sessions" && options?.method !== "POST") return Response.json({ sessions: [] });
      return originalFetch(url, options);
    }));
    render(<App />);
    expect(await screen.findByRole("heading", { level: 1, name: "Agents" })).toBeTruthy();
    expect(screen.queryByText(/What should .+ work on\?/)).toBeNull();
  });

  it("shows employee threads in personal Chat despite a legacy collapsed sidebar preference", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    localStorage.setItem("shiba:sidebar-collapsed", "true");
    localStorage.removeItem("shiba:personal-threads-sidebar-collapsed");
    window.history.replaceState(null, "", "/threads/");
    const originalFetch = fetch;
    const employee = {
      id: "employee-1",
      slug: "finance-auditor",
      version: 1,
      config: { name: "Finance Auditor", instructions: "Review supplied records.", harness: "opencode", roleTemplateId: "finance" },
    };
    const thread = {
      id: "thread-budget",
      name: "Budget review",
      agentName: "web:test-operator:thread-budget",
      updatedAt: 123,
      metadata: { customAgentId: employee.id },
    };
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path.startsWith("/api/custom-agents")) return Response.json({ agents: [employee] });
      if (path === "/api/sessions" && options?.method !== "POST") return Response.json({ sessions: [thread] });
      if (path === "/api/sessions/thread-budget/resume") return Response.json({});
      return originalFetch(url, options);
    }));
    render(<App />);
    await waitFor(() => expect(document.querySelector('aside[aria-label="Agents"]')).not.toBeNull());
    fireEvent.click(await screen.findByRole("button", { name: "Show Finance Auditor threads" }));
    fireEvent.click(screen.getByRole("button", { name: /Budget review/ }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/sessions/thread-budget/resume", { method: "POST" }));
    expect(fetch).not.toHaveBeenCalledWith("/api/runs", expect.objectContaining({ method: "POST" }));
  });

  it("keeps an in-flight chat submission in the reload recovery outbox", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/");
    let releaseSend: (() => void) | undefined;
    mocks.chat.sendMessage.mockImplementationOnce(() => new Promise<void>((resolve) => { releaseSend = resolve; }));
    render(<App />);
    await sendChatMessage("Recover this interrupted chat");
    const scope = composerDraftScope("test-operator", "default");
    await waitFor(() => expect(readSubmittedDraft(scope)?.text).toBe("Recover this interrupted chat"));
    expect(readSubmittedDraft(scope)?.chatMessageId).toBe((mocks.chat.sendMessage.mock.calls[0]?.[0] as { id?: string } | undefined)?.id);
    expect(readDraft(scope)).toBe("");
    await act(async () => { releaseSend?.(); });
    await waitFor(() => expect(readSubmittedDraft(scope)).toBeNull());
  });

  it("returns a failed chat submission from the outbox without replacing a newer draft", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/");
    let rejectSend: ((error: Error) => void) | undefined;
    mocks.chat.sendMessage.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { rejectSend = reject; }));
    render(<App />);
    await sendChatMessage("Recover this failed chat");
    const scope = composerDraftScope("test-operator", "default");
    await waitFor(() => expect(readSubmittedDraft(scope)?.text).toBe("Recover this failed chat"));
    await editChatDraft("Newer draft");
    await act(async () => { rejectSend?.(new Error("offline")); });
    await waitFor(() => expect(readSubmittedDraft(scope)).toBeNull());
    expect((screen.getByRole("textbox", { name: "Task draft" }) as HTMLTextAreaElement).value).toBe("Newer draft");
  });

  it("mounts the browser only in Chat and sends its tool marker only after opt-in", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/");
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/sessions/browser") return Response.json({ state: "none" });
      return originalFetch(url, options);
    }));
    render(<App />);
    try {
      // Idle (no session) the browser bar stays mounted but hidden.
      const browser = (await screen.findByRole("heading", { name: "Browser", hidden: true })).closest("section");
      expect(browser?.hasAttribute("hidden")).toBe(true);
      await screen.findByText("No session");
      await sendChatMessage("Summarize the public site.");
      expect(mocks.chat.sendMessage.mock.calls.at(-1)?.[0]?.metadata).not.toHaveProperty("shibaChatTools");
      fireEvent.click(screen.getByRole("button", { name: "Toggle fixture browser" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Toggle fixture browser" })).toHaveAttribute("aria-pressed", "true"));
      await sendChatMessage("Open the public site.");
      expect(mocks.chat.sendMessage).toHaveBeenLastCalledWith(expect.objectContaining({
        parts: expect.arrayContaining([expect.objectContaining({ type: "text", text: "Open the public site." })]),
        metadata: expect.objectContaining({ shibaMode: "chat", shibaChatTools: ["browser"] }),
      }));
      await editChatDraft("Fix the public site.");
      fireEvent.click(screen.getByRole("button", { name: "Turn into task" }));
      await waitFor(() => expect(screen.queryByRole("heading", { name: "Browser", hidden: true })).toBeNull());
    } finally {
      mocks.chat.sendMessage.mockClear();
    }
  });

  it("lists employee threads and resumes the selected thread without queueing work", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/");
    const originalFetch = fetch;
    const employee = {
      id: "employee-1",
      slug: "finance-auditor",
      version: 1,
      config: { name: "Finance Auditor", instructions: "Review supplied records.", harness: "opencode", roleTemplateId: "finance" },
    };
    const thread = {
      id: "thread-budget",
      name: "Budget review",
      agentName: "web:test-operator:thread-budget",
      updatedAt: 123,
      metadata: { customAgentId: employee.id },
    };
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path.startsWith("/api/custom-agents")) return Response.json({ agents: [employee] });
      if (path.startsWith("/api/sessions") && options?.method !== "POST") return Response.json({ sessions: [thread] });
      return originalFetch(url, options);
    }));
    render(<App />);

    const panel = (await screen.findByRole("list", { name: "Agents" })).closest<HTMLElement>("aside")!;
    fireEvent.click(await within(panel).findByRole("button", { name: "Show Finance Auditor threads" }));
    fireEvent.click(await within(panel).findByRole("button", { name: /Budget review/ }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/sessions/thread-budget/resume", { method: "POST" }));
    expect(fetch).not.toHaveBeenCalledWith("/api/runs", expect.objectContaining({ method: "POST" }));
  });

  it("focuses the chat composer on / in Chat mode", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/");
    render(<App />);
    const draft = await findEditableChatDraft();
    fireEvent.keyDown(window, { key: "/" });
    expect(document.activeElement).toBe(draft);
  });

  it("does not ask for chat suggestions on an employee's runtime thread", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/");
    const originalFetch = fetch;
    const employee = {
      id: "employee-1",
      slug: "finance-auditor",
      version: 1,
      config: { name: "Finance Auditor", instructions: "Review supplied records.", harness: "opencode", roleTemplateId: "finance" },
    };
    const thread = {
      id: "thread-budget",
      name: "Budget review",
      agentName: "web:test-operator:thread-budget",
      updatedAt: 123,
      metadata: { customAgentId: employee.id },
    };
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path.includes("/runtime/state")) return Response.json({ conversationId: thread.id, messages: [], memories: [], executions: [] });
      if (path.startsWith("/api/custom-agents")) return Response.json({ agents: [employee] });
      if (path.startsWith("/api/sessions") && options?.method !== "POST" && !path.includes("/thread-")) return Response.json({ sessions: [thread] });
      if (path === "/api/sessions/thread-budget/resume") return Response.json({});
      if (path.includes("/chat-suggestions")) return Response.json({ suggestions: [] });
      return originalFetch(url, options);
    }));
    render(<App />);
    const panel = (await screen.findByRole("list", { name: "Agents" })).closest<HTMLElement>("aside")!;
    fireEvent.click(await within(panel).findByRole("button", { name: "Show Finance Auditor threads" }));
    fireEvent.click(await within(panel).findByRole("button", { name: /Budget review/ }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/sessions/thread-budget/resume", { method: "POST" }));
    expect(await screen.findByText(/Ask a question, draft a plan/)).toBeTruthy();
    await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 0)); });
    expect(fetch).not.toHaveBeenCalledWith(chatSuggestionsUrl(thread.agentName), expect.anything());
  });

  it("keeps work options and unsent text when switching back to chat and into work again", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/");
    render(<App />);

    const chat = await screen.findByTestId("chat-composer");
    const draft = () => within(chat).getByRole<HTMLTextAreaElement>("textbox", { name: "Task draft" });
    await waitFor(() => expect(draft().disabled).toBe(false));
    fireEvent.change(draft(), { target: { value: "Summarize the release notes" } });
    fireEvent.click(within(chat).getByRole("button", { name: "Turn into task" }));
    const work = await screen.findByTestId("task-composer");
    fireEvent.click(within(work).getByRole("button", { name: "Use local computer" }));
    expect(within(work).getByTestId("selected-runtime").textContent).toBe("local");

    fireEvent.click(screen.getByRole("button", { name: "Back to chat" }));
    const restoredChat = await screen.findByTestId("chat-composer");
    expect((within(restoredChat).getByRole("textbox", { name: "Task draft" }) as HTMLTextAreaElement).value).toBe("Summarize the release notes");
    fireEvent.click(within(restoredChat).getByRole("button", { name: "Turn into task" }));

    const restoredWork = await screen.findByTestId("task-composer");
    expect(within(restoredWork).getByTestId("selected-runtime").textContent).toBe("local");
    expect((within(restoredWork).getByRole("textbox", { name: "Task draft" }) as HTMLTextAreaElement).value).toBe("Summarize the release notes");
  });

  it("opens task review from an employee runtime thread and returns the draft to chat", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/");
    const originalFetch = fetch;
    const employee = {
      id: "employee-1",
      slug: "finance-auditor",
      version: 1,
      config: { name: "Finance Auditor", instructions: "Review supplied records.", harness: "opencode", roleTemplateId: "finance" },
    };
    const thread = {
      id: "thread-budget",
      name: "Budget review",
      agentName: "web:test-operator:thread-budget",
      updatedAt: 123,
      metadata: { customAgentId: employee.id },
    };
    const fetchMock = vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path.startsWith("/api/custom-agents")) return Response.json({ agents: [employee] });
      if (path === "/api/sessions/thread-budget/resume") return Response.json({});
      if (path.startsWith("/api/sessions") && options?.method !== "POST" && !path.includes("/thread-")) return Response.json({ sessions: [thread] });
      if (path.includes("/runtime/state")) return Response.json({ conversationId: thread.id, messages: [], memories: [], executions: [] });
      return originalFetch(url, options);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<App />);

    const panel = (await screen.findByRole("list", { name: "Agents" })).closest<HTMLElement>("aside")!;
    fireEvent.click(await within(panel).findByRole("button", { name: "Show Finance Auditor threads" }));
    fireEvent.click(await within(panel).findByRole("button", { name: /Budget review/ }));
    const message = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Runtime message" });
    const draft = "Check the budget totals";
    const turnIntoTask = screen.getByRole<HTMLButtonElement>("button", { name: "Turn into task" });
    expect(turnIntoTask.disabled).toBe(true);
    fireEvent.change(message, { target: { value: draft } });
    expect(turnIntoTask.disabled).toBe(false);
    fireEvent.click(turnIntoTask);
    expect((await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Task draft" })).value).toBe(draft);
    fireEvent.click(screen.getByRole("button", { name: "Back to chat" }));
    expect((await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Runtime message" })).value).toBe(draft);
    expect(fetchMock.mock.calls.filter(([url, options]) =>
      options?.method === "POST" && (String(url).includes("/api/runs") || String(url).includes("/runtime/chat/stream")),
    )).toEqual([]);
    expect(mocks.chat.sendMessage).not.toHaveBeenCalled();
  });

  it("opens the runs list from Chat after visiting the Work organization chart", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    const originalFetch = fetch;
    const run = {
      runId: "recent-run", task: "Review the workspace report", status: "completed",
      repoUrl: "", sandboxId: "fixture-sandbox", baseBranch: "main", publishPullRequest: false,
      generation: 1, createdAt: 1, updatedAt: 2,
    };
    vi.stubGlobal("fetch", vi.fn((url: string | URL | Request, options?: RequestInit) =>
      String(url).startsWith("/api/runs")
        ? Promise.resolve(Response.json({ runs: [run] }))
        : originalFetch(url, options)));
    render(<App />);

    const views = await screen.findByRole("group", { name: "Work views" });
    fireEvent.click(within(views).getByRole("button", { name: "Organization" }));
    await screen.findByRole("region", { name: "Organization view" });
    pressArea(2);
    const recent = await screen.findByRole("region", { name: "Recent runs" });
    fireEvent.click(within(recent).getByRole("button", { name: /Open all runs/ }));

    expect(await within(await screen.findByRole("region", { name: "List view" })).findByText(run.task)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Organization view" })).toBeNull();
  });

  it.each([false, true])("opens Analytics focused on the selected Recent run (setup guide open: %s)", async (openSetup) => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/");
    const originalFetch = fetch;
    const run = {
      runId: "recent-run",
      task: "Review the workspace report",
      status: "completed",
      repoUrl: "",
      sandboxId: "fixture-sandbox",
      baseBranch: "main",
      publishPullRequest: false,
      generation: 1,
      createdAt: 1,
      updatedAt: 2,
    };
    const otherRun = { ...run, runId: "other-run", task: "Review a different report", createdAt: 3, updatedAt: 4 };
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/whoami" && openSetup) return Response.json({ agent: "test-operator", auth: "better-auth" });
      if (path === "/api/onboarding/progress" && openSetup) {
        return Response.json({
          revision: 1, currentStep: "channels", dismissedAt: 1, activatedAt: 1,
          connectionVerifiedAt: null, firstSuccessfulRunAt: null, acceptedArtifactAt: null,
          draftTaskId: null, draftTask: null,
          evidence: { connectedProvider: false, successfulRun: false, acceptedDeliverable: false },
        });
      }
      if (path.startsWith("/api/runs?") || path === "/api/runs") {
        return Response.json({ runs: [otherRun, run] });
      }
      if (path.startsWith("/api/usage?") || path === "/api/usage") {
        return Response.json({ generatedAt: 1, timezone: "UTC", budgetUsd: null, days: [] });
      }
      return originalFetch(url, options);
    }));
    render(<App />);

    if (openSetup) {
      fireEvent.click(await screen.findByRole("button", { name: "Search" }));
      fireEvent.click(await screen.findByRole("option", { name: "Open setup guide" }));
      await screen.findByRole("region", { name: "What should your first AI employee help with?" });
    }
    const recent = await screen.findByRole("region", { name: "Recent runs" });
    fireEvent.click(within(recent).getByRole("button", { name: new RegExp(run.task) }));
    expect(await screen.findByRole("heading", { name: "Usage" })).toBeTruthy();
    await screen.findByText("No token usage reported yet");
    const selected = await screen.findByRole("row", { name: new RegExp(run.task) });
    expect(selected.getAttribute("aria-current")).toBe("true");
    expect(document.activeElement).toBe(selected);
    expect(window.location.search).toBe(`?tab=analytics&inspectRun=${run.runId}`);
    expect(screen.getByRole("row", { name: new RegExp(otherRun.task) }).hasAttribute("aria-current")).toBe(false);
    expect(screen.queryByRole("region", { name: "What should your first AI employee help with?" })).toBeNull();
    expect(fetch).not.toHaveBeenCalledWith("/api/sessions/recent-run/resume", { method: "POST" });

    // Pull requests left navigation; it is still reachable by link.
    await act(async () => {
      window.history.pushState(null, "", "/work/?tab=diff");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    const diffRun = await screen.findByRole("combobox", { name: "Select run for diff inspection" });
    fireEvent.change(diffRun, { target: { value: otherRun.runId } });
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const settingsList = within(await screen.findByRole("complementary", { name: "Settings" }));
    fireEvent.click(settingsList.getByRole("button", { name: "Advanced" }));
    fireEvent.click(settingsList.getByRole("button", { name: "Analytics" }));
    const usageRow = await screen.findByRole("row", { name: new RegExp(otherRun.task) });
    expect(usageRow.hasAttribute("aria-current")).toBe(false);
    expect(document.activeElement).not.toBe(usageRow);
    expect(window.location.search).toBe("?tab=analytics");

    // Analytics was reached through Settings, so Back passes Settings first.
    await act(async () => { window.history.back(); });
    await waitFor(() => expect(window.location.pathname + window.location.search).toContain("/settings/?section="));
    await act(async () => { window.history.back(); });
    await screen.findByRole("combobox", { name: "Select run for diff inspection" });
    await act(async () => { window.history.back(); });
    await screen.findByRole("heading", { name: "Usage" });
    const restored = await screen.findByRole("row", { name: new RegExp(run.task) });
    expect(restored.getAttribute("aria-current")).toBe("true");
    expect(window.location.search).toBe(`?tab=analytics&inspectRun=${run.runId}`);
  });

  it("opens the returned approval from Chat and follows its server-linked run after approval", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/");
    const originalFetch = fetch;
    let queued = false, approved = false;
    const payload = { task: "END_TO_END_DRAFT", publishPullRequest: false };
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path.startsWith("/api/runs") && options?.method === "POST") { queued = true; return Response.json({ approvalId: "server-gate" }); }
      if (path === "/api/approvals" && options?.method === "POST") { approved = true; return Response.json({ result: "approved" }); }
      if (path === "/api/approvals") return Response.json({ approvals: queued && !approved ? [{ approvalId: "server-gate", threadKey: "server-thread", task: payload.task, repoUrl: "", status: "pending", createdAt: 1, kind: "run", payload }] : [], decided: [] });
      if (path.startsWith("/api/runs")) return Response.json({ runs: approved ? [{ runId: "server-linked-run", task: payload.task, status: "completed", repoUrl: "", sandboxId: "fixture-sandbox", baseBranch: "main", publishPullRequest: false, generation: 1, createdAt: 1, updatedAt: 2, summary: "Captured fixture output", approval: { approvalId: "server-gate" } }] : [] });
      return originalFetch(url, options);
    }));
    render(<App />);
    await screen.findByRole("textbox", { name: "Task draft" });
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Task draft" }) as HTMLTextAreaElement).disabled).toBe(false));
    fireEvent.change(screen.getByRole("textbox", { name: "Task draft" }), { target: { value: payload.task } });
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Task draft" }) as HTMLTextAreaElement).value).toBe(payload.task));
    fireEvent.click(screen.getByRole("button", { name: "Turn into task" }));
    fireEvent.click(screen.getByRole("button", { name: "Use automatic workspace" }));
    fireEvent.click(screen.getByRole("button", { name: "Queue fixture task" }));
    const approval = await screen.findByRole("dialog", { name: `Work inspector: ${payload.task}` }, { timeout: 5_000 });
    expect(window.location.pathname).toBe("/work/");
    expect(new URLSearchParams(window.location.search).get("task")).toBe("server-gate");
    expect(new URLSearchParams(window.location.search).get("taskKind")).toBe("approval");
    expect(approved).toBe(false);
    fireEvent.click(within(approval).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("task")).toBe("server-linked-run"));
    expect(new URLSearchParams(window.location.search).get("taskKind")).toBe("run");
    fireEvent.click(within(await screen.findByRole("dialog", { name: `Work inspector: ${payload.task}` })).getByRole("tab", { name: "Output" }));
    expect(await screen.findByText("Captured fixture output")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close task" }));
    pressArea(2);
    await screen.findByRole("textbox", { name: "Task draft" });
    pressArea(3);
    await screen.findByRole("region", { name: "Board view" });
    expect(screen.queryByRole("dialog")).toBeNull();
  }, 15_000);

  it("sends a chat draft turned into work to the artifact workspace when no repository is known", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/");
    const originalFetch = fetch;
    const queued: Array<{ executionTarget?: { kind?: string } }> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url).startsWith("/api/runs") && options?.method === "POST") {
        queued.push(JSON.parse(String(options.body)));
        return Response.json({ approvalId: "first-task" });
      }
      return originalFetch(url, options);
    }));
    render(<App />);
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Task draft" }) as HTMLTextAreaElement).disabled).toBe(false));
    fireEvent.change(screen.getByRole("textbox", { name: "Task draft" }), { target: { value: "Draft a launch brief" } });
    fireEvent.click(screen.getByRole("button", { name: "Turn into task" }));
    fireEvent.click(await screen.findByRole("button", { name: "Queue fixture task" }));
    await waitFor(() => expect(queued).toHaveLength(1));
    expect(queued[0]?.executionTarget?.kind).toBe("artifact-workspace");
  });

  it("queues an artifact task even when a hidden repo setup selection stayed enabled", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/");
    const originalFetch = fetch;
    const queued: Array<{ executionTarget?: { kind?: string }; runSetup?: unknown }> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url).startsWith("/api/runs") && options?.method === "POST") {
        queued.push(JSON.parse(String(options.body)));
        return Response.json({ approvalId: "first-task" });
      }
      return originalFetch(url, options);
    }));
    render(<App />);
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Task draft" }) as HTMLTextAreaElement).disabled).toBe(false));
    fireEvent.change(screen.getByRole("textbox", { name: "Task draft" }), { target: { value: "Draft a launch brief" } });
    fireEvent.click(screen.getByRole("button", { name: "Turn into task" }));
    fireEvent.click(await screen.findByRole("button", { name: "Enable repo setup" }));
    fireEvent.click(screen.getByRole("button", { name: "Queue fixture task" }));
    await waitFor(() => expect(queued).toHaveLength(1));
    expect(queued[0]?.executionTarget?.kind).toBe("artifact-workspace");
    expect(queued[0]?.runSetup).toBeUndefined();
  });

  it("uploads and removes a file from the initial chat composer draft", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/");
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path.startsWith("/api/runs/attachments") && options?.method === "POST") {
        return Response.json({ name: "notes.txt", sha256: "a".repeat(64), size: 13 });
      }
      return originalFetch(url, options);
    }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Attach chat fixture file" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(expect.stringContaining("/api/runs/attachments"), expect.objectContaining({ method: "POST" })));
    expect(await screen.findByText("notes.txt")).toBeTruthy();
    await editChatDraft("Use the attached notes");
    fireEvent.submit(screen.getByTestId("chat-composer"));
    expect(await screen.findByText(/Attachments are supported for sandbox work tasks/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove notes.txt" }));
    await waitFor(() => expect(screen.queryByText("notes.txt")).toBeNull());
    await waitFor(() => expect(screen.queryByText(/Attachments are supported for sandbox work tasks/)).toBeNull());
  });

  it("seals environment variables and attaches files on a cloud artifact task", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/");
    const originalFetch = fetch;
    const queued: Array<{
      executionTarget?: { kind?: string };
      environment?: { sealed?: string; digest?: string };
      attachments?: { name: string; sha256: string; size: number }[];
    }> = [];
    let sealRequests = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path.startsWith("/api/runs/env-seal") && options?.method === "POST") {
        sealRequests += 1;
        return Response.json({ sealed: "sealed-fixture", names: ["FIXTURE_KEY"], digest: "digest-fixture" });
      }
      if (path.startsWith("/api/runs/attachments") && options?.method === "POST") {
        return Response.json({ name: "notes.txt", sha256: "a".repeat(64), size: 13 });
      }
      if (path.startsWith("/api/runs") && options?.method === "POST") {
        queued.push(JSON.parse(String(options.body)));
        return Response.json({ approvalId: "first-task" });
      }
      return originalFetch(url, options);
    }));
    render(<App />);
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Task draft" }) as HTMLTextAreaElement).disabled).toBe(false));
    fireEvent.change(screen.getByRole("textbox", { name: "Task draft" }), { target: { value: "Draft a launch brief" } });
    fireEvent.click(screen.getByRole("button", { name: "Turn into task" }));
    const attachButton = await screen.findByRole("button", { name: "Attach fixture file" });
    fireEvent.click(attachButton);
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(expect.stringContaining("/api/runs/attachments"), expect.objectContaining({ method: "POST" })));
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Add environment variable" }));
    fireEvent.click(screen.getByRole("button", { name: "Queue fixture task" }));
    await waitFor(() => expect(queued).toHaveLength(1));
    expect(sealRequests).toBe(1);
    expect(queued[0]?.executionTarget?.kind).toBe("artifact-workspace");
    expect(queued[0]?.environment).toEqual({ sealed: "sealed-fixture", digest: "digest-fixture" });
    expect(queued[0]?.attachments).toEqual([{ name: "notes.txt", sha256: "a".repeat(64), size: 13 }]);
  });

  it("keeps the Work inspector on the original frozen approval decision path", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/work/?view=board&task=frozen-gate&taskKind=approval&tab=approval");
    const frozen = Object.freeze({ task: "EXACT_FROZEN_INPUT", repoUrl: "https://github.com/fixture/review", publishPullRequest: false });
    const storedApproval = { approvalId: "frozen-gate", threadKey: "frozen-thread", task: "Inspect frozen approval", repoUrl: frozen.repoUrl, createdAt: 1, kind: "run" as const, status: "pending" as const, payload: frozen };
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/approvals") return options?.method === "POST"
        ? Response.json({ result: "rejected" })
        : Response.json({ approvals: [storedApproval], decided: [] });
      return originalFetch(url, options);
    }));
    render(<App />);
    const inspector = await screen.findByRole("dialog", { name: "Work inspector: Inspect frozen approval" });
    expect(JSON.parse(inspector.querySelector("pre")!.textContent!)).toEqual(frozen);
    expect(window.location.pathname).toBe("/work/");
    expect(fetch).not.toHaveBeenCalledWith("/api/approvals", expect.objectContaining({ method: "POST" }));
    fireEvent.click(within(inspector).getByRole("button", { name: "Reject" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/approvals", expect.objectContaining({
      method: "POST", body: JSON.stringify({ threadKey: "frozen-thread", approvalId: "frozen-gate", approved: false, expectedInputHash: storedApprovalInputHash(storedApproval) }),
    })));
    expect(frozen.task).toBe("EXACT_FROZEN_INPUT");
    fireEvent.keyDown(inspector, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Work inspector: Inspect frozen approval" })).toBeNull());
    expect(new URLSearchParams(window.location.search).has("task")).toBe(false);
    expect(new URLSearchParams(window.location.search).get("view")).toBe("board");
  });

  it("keeps a prompt deep link through StrictMode render retries", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/app/?prompt=STRICT_PROMPT_FIXTURE");
    render(<StrictMode><App /></StrictMode>);
    const draft = await screen.findByRole("textbox", { name: "Task draft" });
    await waitFor(() => expect((draft as HTMLTextAreaElement).value).toBe("STRICT_PROMPT_FIXTURE"));
    expect(window.location.pathname).toBe("/threads/");
    expect(new URLSearchParams(window.location.search).has("prompt")).toBe(false);
  });

  it("quotes an employee reply into the chat draft without sending it", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/");
    const previous = mocks.chat.messages;
    mocks.chat.messages = [{ id: "reply-1", role: "assistant", parts: [{ type: "text", text: "Ship it on Friday." }] }] as never;
    try {
      render(<App />);
      const draft = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Task draft" });
      await waitFor(() => expect(draft.disabled).toBe(false));
      fireEvent.change(draft, { target: { value: "Why Friday?" } });
      fireEvent.click(await screen.findByRole("button", { name: "Reply to this message" }));
      await waitFor(() => expect(draft.value).toBe("> Ship it on Friday.\n\nWhy Friday?"));
      expect(mocks.chat.sendMessage).not.toHaveBeenCalled();
    } finally {
      mocks.chat.messages = previous;
    }
  });

  it("waits for a recovering turn before asking for chat suggestions", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/");
    const previous = { messages: mocks.chat.messages, isRecovering: mocks.chat.isRecovering };
    mocks.chat.messages = [{ id: "reply-1", role: "assistant", parts: [{ type: "text", text: "Done." }] }] as never;
    mocks.chat.isRecovering = true;
    const askedBefore = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes("/chat-suggestions")).length;
    try {
      const view = render(<App />);
      await screen.findByRole("textbox", { name: "Task draft" });
      await act(async () => {});
      expect(askedBefore()).toBe(0);
      mocks.chat.isRecovering = false;
      view.rerender(<App />);
      await waitFor(() => expect(askedBefore()).toBe(1));
    } finally {
      mocks.chat.messages = previous.messages;
      mocks.chat.isRecovering = previous.isRecovering;
    }
  });

  it("reviews the Chat draft in the existing Work composer without submitting it", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/");
    render(<App />);
    const draft = await findEditableChatDraft();
    fireEvent.change(draft, { target: { value: "@Fixture inspect the release plan" } });
    fireEvent.click(screen.getByRole("button", { name: "Turn into task" }));
    await screen.findByTestId("task-composer");
    expect((screen.getByRole("textbox", { name: "Task draft" }) as HTMLTextAreaElement).value).toBe("@Fixture inspect the release plan");
    expect(window.location.pathname).toBe("/threads/");
    expect(fetch).not.toHaveBeenCalledWith("/api/runs", expect.objectContaining({ method: "POST" }));
    expect(localStorage.getItem("shiba:conversation-mode:default")).toBe("work");
  });

  it("keeps interactive questions visible when returning from task review to a streaming legacy chat", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    localStorage.setItem("shiba:conversation-mode:default", "work");
    window.history.replaceState(null, "", "/threads/");
    const previous = { messages: mocks.chat.messages, isStreaming: mocks.chat.isStreaming };
    mocks.chat.messages = [{ id: "work-reply", role: "assistant", metadata: { shibaMode: "work" }, parts: [{ type: "text", text: "The task is waiting for your answer." }] }] as never;
    mocks.chat.isStreaming = true;
    const originalFetch = fetch;
    const question = { version: 1, id: "next_step", type: "quick_replies", prompt: "Continue the task?", options: [{ id: "next", label: "Next" }] };
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url).startsWith("/api/runs/test-operator/ui-blocks")) {
        return Response.json({ questions: [{ blockId: question.id, block: question, fallbackText: "Continue the task?", status: "pending" }] });
      }
      return originalFetch(url, options);
    }));
    try {
      render(<App />);
      expect(await screen.findByRole("button", { name: "Next" })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Back to chat" }));
      expect(await screen.findByRole("button", { name: "Next" })).toBeTruthy();
    } finally {
      mocks.chat.messages = previous.messages;
      mocks.chat.isStreaming = previous.isStreaming;
    }
  });

  it("queues Chat follow-ups during streaming and drains them in order without interrupting", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/");
    const previousStreaming = mocks.chat.isStreaming;
    try {
      const view = render(<App />);
      const draft = await findEditableChatDraft();
      // An ordinary first message proves the agent identity resolved, so the
      // composer scope the queue is keyed to is the real one.
      fireEvent.change(draft, { target: { value: "Start the analysis" } });
      await act(async () => fireEvent.submit(screen.getByTestId("chat-composer")));
      await waitFor(() => expect(mocks.chat.sendMessage).toHaveBeenCalledWith(chatPayloadWithText("Start the analysis")));
      const sentBefore = mocks.chat.sendMessage.mock.calls.length;
      mocks.chat.isStreaming = true;
      view.rerender(<App />);
      fireEvent.change(draft, { target: { value: "First follow-up" } });
      fireEvent.keyDown(draft, { key: "Enter" });
      // Nothing sends mid-stream: the turn waits in the tray and the box clears.
      expect(mocks.chat.sendMessage.mock.calls.length).toBe(sentBefore);
      expect(screen.getByRole("group", { name: "Queued messages" }).textContent).toContain("First follow-up");
      expect((draft as HTMLTextAreaElement).value).toBe("");
      fireEvent.change(draft, { target: { value: "Second follow-up" } });
      fireEvent.keyDown(draft, { key: "Enter" });
      expect(screen.getByRole("group", { name: "Queued messages" }).textContent).toContain("2 queued");
      // When the response finishes the queue drains in order through the
      // ordinary chat send path — one chat turn each, no work dispatched.
      mocks.chat.isStreaming = false;
      view.rerender(<App />);
      await waitFor(() => expect(mocks.chat.sendMessage).toHaveBeenCalledWith(chatPayloadWithText("First follow-up")));
      await waitFor(() => expect(mocks.chat.sendMessage).toHaveBeenCalledWith(chatPayloadWithText("Second follow-up")));
      const calls = mocks.chat.sendMessage.mock.calls.map(([message]) => sentMessageText(message));
      expect(calls.indexOf("First follow-up")).toBeLessThan(calls.indexOf("Second follow-up"));
      expect(fetch).not.toHaveBeenCalledWith("/api/runs", expect.objectContaining({ method: "POST" }));
      await waitFor(() => expect(screen.queryByRole("group", { name: "Queued messages" })).toBeNull());
    } finally {
      mocks.chat.isStreaming = previousStreaming;
      mocks.chat.sendMessage.mockClear();
    }
  });

  it("keeps queued follow-ups paused when stop interrupts a draining send", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/");
    const previousStreaming = mocks.chat.isStreaming;
    try {
      const view = render(<App />);
      const draft = await findEditableChatDraft();
      fireEvent.change(draft, { target: { value: "Start the analysis" } });
      await act(async () => fireEvent.submit(screen.getByTestId("chat-composer")));
      await waitFor(() => expect(mocks.chat.sendMessage).toHaveBeenCalledWith(chatPayloadWithText("Start the analysis")));
      mocks.chat.isStreaming = true;
      view.rerender(<App />);
      fireEvent.change(draft, { target: { value: "First follow-up" } });
      fireEvent.keyDown(draft, { key: "Enter" });
      fireEvent.change(draft, { target: { value: "Second follow-up" } });
      fireEvent.keyDown(draft, { key: "Enter" });

      let releaseFirst!: () => void;
      mocks.chat.sendMessage.mockImplementationOnce(() => new Promise<void>((resolve) => { releaseFirst = resolve; }));
      mocks.chat.isStreaming = false;
      view.rerender(<App />);
      await waitFor(() => expect(mocks.chat.sendMessage).toHaveBeenCalledWith(chatPayloadWithText("First follow-up")));
      fireEvent.click(screen.getByRole("button", { name: "Stop response" }));
      releaseFirst();
      await act(async () => {});

      const sentTexts = () => mocks.chat.sendMessage.mock.calls.map(([message]) => sentMessageText(message));
      expect(sentTexts()).not.toContain("Second follow-up");
      expect(screen.getByRole("group", { name: "Queued messages" }).textContent).toContain("Second follow-up");

      fireEvent.change(draft, { target: { value: "Resume manually" } });
      await act(async () => fireEvent.submit(screen.getByTestId("chat-composer")));
      await waitFor(() => expect(mocks.chat.sendMessage).toHaveBeenCalledWith(chatPayloadWithText("Resume manually")));
      await waitFor(() => expect(mocks.chat.sendMessage).toHaveBeenCalledWith(chatPayloadWithText("Second follow-up")));
    } finally {
      mocks.chat.isStreaming = previousStreaming;
      mocks.chat.sendMessage.mockReset();
    }
  });

  it("does not erase a matching unsent draft when a queued follow-up drains", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/");
    const previousStreaming = mocks.chat.isStreaming;
    try {
      const view = render(<App />);
      const draft = await findEditableChatDraft();
      fireEvent.change(draft, { target: { value: "Start the analysis" } });
      await act(async () => fireEvent.submit(screen.getByTestId("chat-composer")));
      await waitFor(() => expect(mocks.chat.sendMessage).toHaveBeenCalledWith(chatPayloadWithText("Start the analysis")));
      mocks.chat.isStreaming = true;
      view.rerender(<App />);
      fireEvent.change(draft, { target: { value: "Repeat me" } });
      fireEvent.keyDown(draft, { key: "Enter" });
      fireEvent.change(draft, { target: { value: "Repeat me" } });

      mocks.chat.isStreaming = false;
      view.rerender(<App />);
      await waitFor(() => expect(mocks.chat.sendMessage).toHaveBeenCalledWith(chatPayloadWithText("Repeat me")));
      expect((draft as HTMLTextAreaElement).value).toBe("Repeat me");
    } finally {
      mocks.chat.isStreaming = previousStreaming;
      mocks.chat.sendMessage.mockClear();
    }
  });

  it("keeps queued follow-ups until the chat connection is ready", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/");
    const previousStreaming = mocks.chat.isStreaming;
    const previousIdentified = mocks.agent.identified;
    try {
      const view = render(<App />);
      const draft = await findEditableChatDraft();
      fireEvent.change(draft, { target: { value: "Start the analysis" } });
      await act(async () => fireEvent.submit(screen.getByTestId("chat-composer")));
      await waitFor(() => expect(mocks.chat.sendMessage).toHaveBeenCalledWith(chatPayloadWithText("Start the analysis")));
      const sentBefore = mocks.chat.sendMessage.mock.calls.length;
      mocks.chat.isStreaming = true;
      view.rerender(<App />);
      fireEvent.change(draft, { target: { value: "Wait for reconnect" } });
      fireEvent.keyDown(draft, { key: "Enter" });

      mocks.agent.identified = false;
      mocks.chat.isStreaming = false;
      view.rerender(<App />);
      await act(async () => {});
      expect(mocks.chat.sendMessage.mock.calls.length).toBe(sentBefore);
      expect(screen.getByRole("group", { name: "Queued messages" }).textContent).toContain("Wait for reconnect");

      mocks.agent.identified = true;
      view.rerender(<App />);
      await waitFor(() => expect(mocks.chat.sendMessage).toHaveBeenCalledWith(chatPayloadWithText("Wait for reconnect")));
    } finally {
      mocks.agent.identified = previousIdentified;
      mocks.chat.isStreaming = previousStreaming;
      mocks.chat.sendMessage.mockClear();
    }
  });

  it.each([
    ["/app/?tab=run-registry", "/settings/"],
    ["/app/?tab=orchestrator", "/settings/"],
    ["/app/?view=mailbox", "/settings/"],
    ["/app/?tab=dashboard", "/home/"],
    ["/app/?tab=integrations", "/settings/"],
  ])("keeps legacy entry %s on its resolved surface", async (entry, expected) => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", entry);
    render(<App />);
    await waitFor(() => expect(window.location.pathname).toBe(expected));
    expect(fetch).not.toHaveBeenCalledWith("/api/runs", expect.objectContaining({ method: "POST" }));
  });

  it.each([
    ["/home/", null], ["/work/", null], ["/threads/", null], ["/memory/?tab=files", null], ["/custom-agents/", "Agents"],
    ["/settings/", "General"], ["/custom-agents/?tab=team", "Your team workspace"], ["/settings/?tab=providers", "Providers"], ["/settings/?tab=agents", "MCP"], ["/settings/?tab=remote", "Remote Access"],
  ])("has one main region at %s, without the top bar in it, and the title of the page", async (path, title) => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", path);
    render(<App />);
    // The page that shows while the session loads has a main region of its own.
    const topBarButton = await screen.findByRole("button", { name: "Open command menu" });
    const main = screen.getByRole("main");
    expect(main.contains(topBarButton)).toBe(false);
    if (title) expect((await within(main).findByRole("heading", { level: 1 })).textContent).toContain(title);
  });

  it("opens General when no section is selected", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/settings/");
    render(<App />);
    await screen.findByRole("heading", { name: "General" });
    expect(new URLSearchParams(window.location.search).get("section")).toBe("workspace");
  });

  it("goes back to the list of apps when Apps is chosen on one of its advanced pages", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/settings/?tab=marketplace&marketplace=agents");
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) =>
      ["/api/setup/status", "/api/mailboxes"].includes(String(url)) ? Response.json({ error: "unavailable" }, { status: 503 }) : originalFetch(url, options)));
    render(<App />);
    expect(await screen.findByRole("heading", { level: 1, name: "Employee templates" })).toBeTruthy();
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("tab")).toBe("integrations"));
    fireEvent.click(within(screen.getByRole("complementary", { name: "Primary Left Rail" })).getByRole("button", { name: "Apps" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Apps" })).toBeTruthy();
    expect(window.location.pathname + window.location.search).toBe("/settings/?tab=integrations");
    await act(async () => { window.history.back(); });
    expect(await screen.findByRole("heading", { level: 1, name: "Employee templates" })).toBeTruthy();
  });

  it("restores the Settings section on history navigation without dispatching work", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/settings/?section=appearance");
    render(<App />);
    await screen.findByRole("heading", { name: "Settings" });
    expect(new URLSearchParams(window.location.search).get("section")).toBe("appearance");
    await act(async () => {
      window.history.pushState(null, "", "/work/?view=timeline");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await screen.findByRole("region", { name: "Timeline view" });
    await act(async () => {
      window.history.replaceState(null, "", "/settings/?section=appearance");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await screen.findByRole("heading", { name: "Settings" });
    expect(new URLSearchParams(window.location.search).get("section")).toBe("appearance");
    expect(fetch).not.toHaveBeenCalledWith("/api/runs", expect.objectContaining({ method: "POST" }));
  });

  it("lands a bare /settings/ on General, on first load and on history navigation, and keeps explicit sections", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    const section = () => new URLSearchParams(window.location.search).get("section");
    const travel = async (url: string) => {
      await act(async () => {
        window.history.pushState(null, "", url);
        window.dispatchEvent(new PopStateEvent("popstate"));
      });
    };
    window.history.replaceState(null, "", "/settings/");
    render(<App />);
    await screen.findByRole("heading", { name: "Settings" });
    await waitFor(() => expect(section()).toBe("workspace"));
    await travel("/work/?view=timeline");
    await screen.findByRole("region", { name: "Timeline view" });
    await travel("/settings/?section=appearance");
    await screen.findByRole("heading", { name: "Settings" });
    expect(section()).toBe("appearance");
    await travel("/work/?view=timeline");
    await screen.findByRole("region", { name: "Timeline view" });
    await travel("/settings/");
    await screen.findByRole("heading", { name: "Settings" });
    await waitFor(() => expect(section()).toBe("workspace"));
  });

  it("preserves an explicit local artifact selection instead of silently switching to sandbox", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    localStorage.setItem("shiba:conversation-mode:default", "work");
    window.history.replaceState(null, "", "/threads/");
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Use local computer" }));
    fireEvent.click(screen.getByRole("button", { name: "Use automatic workspace" }));
    await waitFor(() => expect(screen.getByTestId("selected-runtime").textContent).toBe("local"));
  });

  it("retries an unacknowledged automatic workspace with one frozen target and command receipt", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    localStorage.setItem("shiba:conversation-mode:default", "work");
    window.history.replaceState(null, "", "/threads/");
    const originalFetch = fetch;
    const attempts: Array<{ commandId: string; task: string; executionTarget: { workspaceId: string } }> = [];
    const receipts = new Map<string, string>();
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url).startsWith("/api/runs") && options?.method === "POST") {
        const body = JSON.parse(String(options.body)) as typeof attempts[number];
        attempts.push(body);
        if (!receipts.has(body.commandId)) receipts.set(body.commandId, `approval-${receipts.size + 1}`);
        if (attempts.length === 1 || attempts.length === 3) throw new TypeError("Accepted response was lost");
        return Response.json({ approvalId: receipts.get(body.commandId) });
      }
      if (String(url) === "/api/approvals") return Response.json({ approvals: [...receipts].map(([commandId, approvalId]) => ({
        approvalId, threadKey: "", task: attempts.find((attempt) => attempt.commandId === commandId)?.task,
        status: "pending", kind: "run", createdAt: 1,
      })), decided: [] });
      return originalFetch(url, options);
    }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Use automatic workspace" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Task draft" }), { target: { value: "Prepare an output bundle" } });
    fireEvent.click(screen.getByRole("button", { name: "Queue fixture task" }));
    await screen.findByText(/Accepted response was lost/);
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Task draft" }) as HTMLTextAreaElement).value).toBe("Prepare an output bundle"));
    fireEvent.click(screen.getByRole("button", { name: "Queue fixture task" }));
    await screen.findAllByText(/Draft queued/);
    expect(attempts).toHaveLength(2);
    expect(attempts[1]).toEqual(attempts[0]);
    expect(attempts[0]?.executionTarget.workspaceId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(receipts.size).toBe(1);
    expect(window.location.pathname).toBe("/work/");
    fireEvent.click(await screen.findByRole("button", { name: "Close task" }));
    pressArea(2);
    await screen.findByRole("textbox", { name: "Task draft" });
    fireEvent.change(screen.getByRole("textbox", { name: "Task draft" }), { target: { value: "Prepare an output bundle" } });
    fireEvent.click(screen.getByRole("button", { name: "Queue fixture task" }));
    await screen.findByText(/Accepted response was lost/);
    expect(attempts).toHaveLength(3);
    expect(attempts[2]?.commandId).not.toBe(attempts[0]?.commandId);
    expect(attempts[2]?.executionTarget.workspaceId).not.toBe(attempts[0]?.executionTarget.workspaceId);
    expect(receipts.size).toBe(2);
    fireEvent.change(screen.getByRole("textbox", { name: "Task draft" }), { target: { value: "Prepare a changed output bundle" } });
    fireEvent.click(screen.getByRole("button", { name: "Queue fixture task" }));
    await screen.findAllByText(/Draft queued/);
    expect(attempts).toHaveLength(4);
    expect(attempts[3]?.commandId).not.toBe(attempts[2]?.commandId);
    expect(attempts[3]?.executionTarget.workspaceId).not.toBe(attempts[2]?.executionTarget.workspaceId);
    expect(receipts.size).toBe(3);
    expect(mocks.chat.sendMessage).not.toHaveBeenCalled();
  });

  it("opens /?prompt=x in Threads with the prompt visible", async () => {
    window.history.replaceState(null, "", "/?prompt=x");
    render(<App />);
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Task draft" }) as HTMLTextAreaElement).value).toBe("x"));
    expect(window.location.pathname).toBe("/threads/");
    expect(window.location.search).toBe("");
  });

  it("opens the Outputs video handoff as an unsent Chat draft", async () => {
    window.history.replaceState(null, "", `/threads/?${new URLSearchParams({ prompt: "Create a 9:16 video of " })}`);
    render(<App />);
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Task draft" }) as HTMLTextAreaElement).value).toBe("Create a 9:16 video of "));
    expect(window.location.search).toBe("");
    expect(mocks.chat.sendMessage).not.toHaveBeenCalled();
    await act(async () => {});
    const posts = vi.mocked(fetch).mock.calls.filter(([, options]) => options?.method === "POST").map(([url]) => String(url));
    expect(posts.filter((url) => /\/api\/(runs|sessions|approvals|outputs)|chat-suggestions|video|image/.test(url))).toEqual([]);
  });

  it("opens the Agents landing at root and after popstate, with the menu on Agents", async () => {
    window.history.replaceState(null, "", "/");
    render(<App />);
    await screen.findByText(/What should Shiba work on\?/);
    const rail = within(screen.getByRole("navigation", { name: "Workspace areas" }));
    expect(rail.getByRole("button", { name: "Agents" }).getAttribute("aria-current")).toBe("true");
    expect(screen.queryByRole("heading", { level: 1, name: "Agents" })).toBeNull();
    fireEvent.click(rail.getByRole("button", { name: "Library" }));
    await waitFor(() => expect(rail.getByRole("button", { name: "Agents" }).getAttribute("aria-current")).toBeNull());
    act(() => { window.history.replaceState(null, "", "/"); window.dispatchEvent(new PopStateEvent("popstate")); });
    await screen.findByText(/What should Shiba work on\?/);
    expect(rail.getByRole("button", { name: "Agents" }).getAttribute("aria-current")).toBe("true");
  });

  it("keeps the details panel closed on the Agents landing and from the menu", async () => {
    window.history.replaceState(null, "", "/");
    render(<App />);
    await screen.findByText(/What should Shiba work on\?/);
    expect(screen.queryByRole("complementary", { name: "Employee details" })).toBeNull();
    const rail = within(screen.getByRole("navigation", { name: "Workspace areas" }));
    fireEvent.click(rail.getByRole("button", { name: "Library" }));
    fireEvent.click(rail.getByRole("button", { name: "Agents" }));
    await screen.findByText(/What should Shiba work on\?/);
    expect(screen.queryByRole("complementary", { name: "Employee details" })).toBeNull();
  });

  it("opens the list first when a person taps Agents on a phone, then the page they choose", async () => {
    showPhoneScreen();
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/");
    const { container } = render(<App />);
    await screen.findByText(/What should Shiba work on\?/);
    const phoneList = () => container.querySelector<HTMLElement>(".shiba-phone-list");
    expect(phoneList()).toBeNull();
    const openList = async () => {
      fireEvent.click(within(await screen.findByRole("navigation", { name: "Main pages" })).getByRole("button", { name: "Agents" }));
      await waitFor(() => expect(phoneList()).not.toBeNull());
    };
    await openList();
    fireEvent.click(within(phoneList()!).getByRole("button", { name: "Jobs" }));
    await waitFor(() => expect(phoneList()).toBeNull());
    expect(window.location.search).toContain("jobs");
    await openList();
    fireEvent.click(within(phoneList()!).getByRole("button", { name: /Default session/ }));
    await waitFor(() => expect(phoneList()).toBeNull());
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) =>
      String(url) === "/api/sessions" && options?.method === "POST"
        ? Response.json({ session: { id: "12121212-1212-4212-8212-121212121212", name: "New chat", agentName: "web:test-operator:new", updatedAt: 1 } })
        : originalFetch(url, options)));
    await openList();
    fireEvent.click(within(phoneList()!).getByRole("button", { name: "New chat" }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe("12121212-1212-4212-8212-121212121212"));
    expect(phoneList()).toBeNull();
  });

  it.each(["/work/", "/tasks/"])("does not redirect explicit %s when first-run progress resolves late", async (path) => {
    window.history.replaceState(null, "", path);
    const originalFetch = fetch;
    let resolveProgress!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn((url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/whoami") return Promise.resolve(Response.json({ agent: "test-operator", auth: "better-auth" }));
      if (String(url) === "/api/onboarding/progress") return new Promise<Response>((resolve) => { resolveProgress = resolve; });
      return originalFetch(url, options);
    }));
    render(<App />);
    await screen.findByRole("button", { name: "Agents" });
    await waitFor(() => expect(resolveProgress).toBeTypeOf("function"));
    await act(async () => resolveProgress(Response.json({ revision: 1, activatedAt: null, dismissedAt: null })));
    expect(window.location.pathname).toBe(path === "/tasks/" ? "/work/" : path);
    expect(screen.queryByTestId("chat-composer")).toBeNull();
  });

  it("selects a custom agent explicitly and restores built-in defaults", async () => {
    window.history.replaceState(null, "", "/tasks/");
    const originalFetch = fetch;
    const template = EMPLOYEE_TEMPLATES.find((item) => item.id === "research")!;
    const profile = { id: "research-agent", slug: template.slug, version: 1, config: { ...template.config, harness: "codex", defaultRepoUrl: "https://github.com/custom/repo" } };
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/setup/status") return Response.json({ models: { harness: "opencode", coding: "default" }, doctor: { roles: [] } });
      if (String(url).startsWith("/api/runs") && options?.method === "POST") return Response.json({ error: "Repository access denied" }, { status: 403 });
      if (String(url) === "/api/custom-agents") return Response.json({ agents: [profile] });
      return originalFetch(url, options);
    }));
    render(<App />);
    const select = await screen.findByRole("combobox", { name: "Choose an employee" }) as HTMLSelectElement;
    await screen.findByRole("option", { name: new RegExp(profile.config.name) });
    const repo = screen.getByRole("combobox", { name: "GitHub repository" }) as HTMLInputElement;
    expect(select.value).toBe("");
    expect(repo.value).toBe("");
    fireEvent.change(repo, { target: { value: "my/repo" } });
    fireEvent.change(select, { target: { value: profile.id } });
    expect(select.value).toBe(profile.id);
    expect(screen.getByText("custom/repo")).toBeTruthy();
    await screen.findByText(/This model override has not been checked/);
    fireEvent.change(screen.getByRole("textbox", { name: "What do you want done?" }), { target: { value: "Fix the issue" } });
    fireEvent.submit(screen.getByRole("form", { name: "Hand off work" }));
    expect((await screen.findByText("Run could not be queued: Repository access denied")).getAttribute("role")).toBe("status");
    const scope = composerDraftScope("test-operator", "default");
    expect(readDraft(scope)).toBe("Fix the issue");
    expect(readSubmittedDraft(scope)).toBeNull();
    expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/api\/runs/), expect.objectContaining({ method: "POST", body: expect.stringContaining('"customAgentId":"research-agent"') }));
    fireEvent.change(select, { target: { value: "" } });
    expect(select.value).toBe("");
    expect((screen.getByRole("combobox", { name: "GitHub repository" }) as HTMLInputElement).value).toBe("my/repo");
  });

  it("keeps a quick-add draft in the composer after creating and navigating to a thread", async () => {
    window.history.replaceState(null, "", "/work/");
    render(<App />);
    const input = await screen.findByRole("textbox", { name: "Describe a task" });
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/sessions", expect.objectContaining({ cache: "no-store" })));
    await act(async () => {});
    fireEvent.change(input, { target: { value: "Investigate latency" } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Task draft" }) as HTMLTextAreaElement).value).toBe("Investigate latency"));
    expect(fetch).toHaveBeenCalledWith("/api/sessions", expect.objectContaining({ method: "POST" }));
    expect(window.location.pathname).toBe("/threads/");
    expect(readDraft(composerDraftScope("test-operator", "new-thread"))).toBe("Investigate latency");
    expect(readDraft("new-thread")).toBe("");
    expect(readDraft(composerDraftScope("another-operator", "new-thread"))).toBe("");
  });

  it("puts the text from the Home box in the message box of the employee's new chat", async () => {
    const originalFetch = fetch;
    const profile = { id: "research-agent", slug: "research-bot", version: 1, config: { ...EMPLOYEE_TEMPLATES.find((item) => item.id === "research")!.config, harness: "opencode" } };
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/custom-agents") return Response.json({ agents: [profile] });
      if (String(url) === "/api/sessions" && options?.method === "POST") return Response.json({ session: { id: "research-thread", name: profile.config.name, agentName: "research-chat", updatedAt: 1, metadata: { customAgentId: profile.id } } });
      return originalFetch(url, options);
    }));
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/home/");
    render(<App />);
    const box = await screen.findByRole("textbox", { name: "What do you need done?" });
    fireEvent.change(box, { target: { value: "Compare three vendors" } });
    const send = screen.getByRole("button", { name: "Open the chat with this message" });
    await waitFor(() => expect(send).toBeEnabled());
    fireEvent.click(send);
    await waitFor(() => expect(window.location.pathname).toBe("/threads/"));
    expect((await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Runtime message" })).value).toBe("Compare three vendors");
    expect(mocks.chat.sendMessage).not.toHaveBeenCalled();
  });

  it("says why a chat did not open from an employee row on Home", async () => {
    const originalFetch = fetch;
    const profile = { id: "research-agent", slug: "research-bot", version: 1, config: { ...EMPLOYEE_TEMPLATES.find((item) => item.id === "research")!.config, harness: "opencode" } };
    let creates = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/custom-agents") return Response.json({ agents: [profile] });
      if (String(url) === "/api/sessions" && options?.method === "POST") { creates += 1; return Response.json({ error: "No room for one more chat." }, { status: 503 }); }
      return originalFetch(url, options);
    }));
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/home/");
    render(<><App /><Toaster /></>);
    const chat = await screen.findByRole("button", { name: /^Chat.*Research bot/ });
    await waitFor(() => { fireEvent.click(chat); expect(creates).toBeGreaterThan(0); });
    expect(await screen.findByText(/No room for one more chat|Could not/)).toBeTruthy();
    expect(window.location.pathname).toBe("/home/");
  });

  it("keeps a quick-add draft when browser storage rejects draft writes", async () => {
    const originalFetch = fetch;
    let finishSessions!: (response: Response) => void;
    let finishCreation!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/sessions") {
        return new Promise<Response>((resolve) => {
          if (options?.method === "POST") finishCreation = resolve;
          else finishSessions = resolve;
        });
      }
      return originalFetch(url, options);
    }));
    const originalSetItem = localStorage.setItem.bind(localStorage);
    const storage = vi.spyOn(localStorage, "setItem").mockImplementation((key, value) => {
      if (key === "shiba-composer-drafts-v1:actor:test-operator") throw new Error("Storage blocked");
      originalSetItem(key, value);
    });
    try {
      render(<App />);
      const input = await screen.findByRole("textbox", { name: "Describe a task" });
      await waitFor(() => expect(finishSessions).toBeTypeOf("function"));
      await act(async () => finishSessions(Response.json({ sessions: [] })));
      fireEvent.change(input, { target: { value: "Keep this task without storage" } });
      fireEvent.submit(input.closest("form")!);
      await waitFor(() => expect(finishCreation).toBeTypeOf("function"));
      await act(async () => finishCreation(Response.json({ session: { id: "new-thread", name: "New thread", agentName: "new-agent", updatedAt: 1 } })));
      expect((screen.getByRole("textbox", { name: "Task draft" }) as HTMLTextAreaElement).value).toBe("Keep this task without storage");
      expect(screen.getByRole("button", { name: "Rename thread" })).toBeTruthy();
      expect(storage).toHaveBeenCalledWith("shiba-composer-drafts-v1:actor:test-operator", expect.any(String));
      expect(readDraft(composerDraftScope("test-operator", "new-thread"))).toBe("");
    } finally {
      storage.mockRestore();
    }
  });

  it.each([503, 404])("keeps a failed quick-add submission retryable when session creation returns %s", async (status) => {
    writeDraft(composerDraftScope("test-operator", "default"), "Original unfinished task");
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/sessions" && options?.method === "POST") return Response.json({}, { status });
      return originalFetch(url, options);
    }));
    render(<App />);
    const input = await screen.findByRole("textbox", { name: "Describe a task" });
    await act(async () => {});
    fireEvent.change(input, { target: { value: "Different quick task" } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/sessions", expect.objectContaining({ method: "POST" })));
    await act(async () => {});
    expect((screen.getByRole("textbox", { name: "Describe a task" }) as HTMLInputElement).value).toBe("");
    expect((await screen.findByRole("alert")).textContent).toContain("Couldn’t add “Different quick task”");
    expect(screen.getByRole("button", { name: "Retry Different quick task" })).toBeTruthy();
    pressArea(2);
    expect((await screen.findByRole("textbox", { name: "Task draft" }) as HTMLTextAreaElement).value).toBe("Original unfinished task");
    expect(readDraft(composerDraftScope("test-operator", "default"))).toBe("Original unfinished task");
  });

  it.each(["quick-add", "new-thread"])("shares one session creation guard across rapid and mixed activation starting with %s", async (entry) => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    writeDraft(composerDraftScope("test-operator", "default"), "Existing thread draft");
    const originalFetch = fetch;
    const template = EMPLOYEE_TEMPLATES.find((item) => item.id === "research")!;
    const profile = { id: "research-agent", slug: template.slug, version: 1, config: { ...template.config, harness: "opencode" } };
    let finish!: (response: Response) => void;
    const createSession = vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; }));
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/custom-agents") return Response.json({ agents: [profile] });
      if (String(url) === "/api/sessions" && options?.method === "POST") return createSession();
      return originalFetch(url, options);
    }));
    render(<App />);
    const newTask = await screen.findByRole("button", { name: "New task" }) as HTMLButtonElement;
    const input = screen.getByRole("textbox", { name: "Describe a task" }) as HTMLInputElement;
    // Creation opens once the thread registry has answered; the burst must land on that state.
    await waitFor(() => expect(newTask.disabled || input.disabled).toBe(false));
    fireEvent.change(input, { target: { value: "Keep quick-add draft" } });
    const form = input.closest("form")!;
    if (entry === "quick-add") fireEvent.submit(form);
    else fireEvent.click(newTask);
    fireEvent.click(newTask);
    fireEvent.click(newTask);
    fireEvent.submit(form);
    fireEvent.click(newTask);
    expect(createSession).toHaveBeenCalledOnce();
    await act(async () => finish(Response.json({}, { status: 503 })));
    expect(readDraft(composerDraftScope("test-operator", "default"))).toBe("Existing thread draft");
    expect(input.value).toBe("");
    fireEvent.click(await screen.findByRole("button", { name: "Retry Keep quick-add draft" }));
    expect(createSession).toHaveBeenCalledTimes(2);
    await act(async () => finish(Response.json({ session: { id: "mixed-thread", name: "New thread", agentName: "new-agent", updatedAt: 1 } })));
    expect((await screen.findByRole("textbox", { name: "Task draft" }) as HTMLTextAreaElement).value).toBe("Keep quick-add draft");
  });

  it("holds task creation until the thread registry answers", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    const originalFetch = fetch;
    let answerRegistry!: () => void;
    const registry = new Promise<void>((resolve) => { answerRegistry = resolve; });
    const createSession = vi.fn(async () => Response.json({ session: { id: "ready-thread", name: "New thread", agentName: "new-agent", updatedAt: 1 } }));
    // The registry read starts right after the commit that made private data
    // available, so the controls it finds are the ones that commit showed.
    const liveAtRegistryRead: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/sessions" && options?.method === "POST") return createSession();
      if (String(url) === "/api/sessions") {
        const controls = document.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button[aria-label="New task"], textarea[aria-label="Describe a task"]');
        liveAtRegistryRead.push(...[...controls].filter((control) => !control.disabled).map((control) => control.getAttribute("aria-label")!));
        await registry;
        return Response.json({ sessions: [], defaultSessionId: "default" });
      }
      return originalFetch(url, options);
    }));
    render(<App />);
    const newTask = await screen.findByRole("button", { name: "New task" }) as HTMLButtonElement;
    const input = screen.getByRole("textbox", { name: "Describe a task" }) as HTMLInputElement;
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/sessions", expect.not.objectContaining({ method: "POST" })));
    expect(liveAtRegistryRead).toEqual([]);
    expect(newTask.disabled).toBe(true);
    expect(input.disabled).toBe(true);
    expect(screen.getByText("Loading your threads…")).toBeTruthy();
    fireEvent.click(newTask);
    fireEvent.keyDown(window, { key: "O", metaKey: true, shiftKey: true });
    expect(createSession).not.toHaveBeenCalled();
    await act(async () => answerRegistry());
    await waitFor(() => expect(newTask.disabled).toBe(false));
    expect(input.disabled).toBe(false);
    expect(screen.queryByText("Loading your threads…")).toBeNull();
    expect(createSession).not.toHaveBeenCalled();
    fireEvent.click(newTask);
    expect(createSession).toHaveBeenCalledOnce();
  });

  it("keeps the command menu's New task inert until the thread registry answers", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    const originalFetch = fetch;
    let answerRegistry!: () => void;
    const registry = new Promise<void>((resolve) => { answerRegistry = resolve; });
    const createSession = vi.fn(async () => Response.json({ session: { id: "palette-thread", name: "New thread", agentName: "new-agent", updatedAt: 1 } }));
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/sessions" && options?.method === "POST") return createSession();
      if (String(url) === "/api/sessions") { await registry; return Response.json({ sessions: [], defaultSessionId: "default" }); }
      return originalFetch(url, options);
    }));
    render(<App />);
    await screen.findByRole("button", { name: "New task" });
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/sessions", expect.not.objectContaining({ method: "POST" })));
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const option = (await screen.findByText("New task…")).closest<HTMLElement>("[role='option']")!;
    expect(option.getAttribute("aria-disabled")).toBe("true");
    expect(within(option).getByText("Loading your threads…")).toBeTruthy();
    fireEvent.click(option);
    expect(createSession).not.toHaveBeenCalled();
    await act(async () => answerRegistry());
    await waitFor(() => expect(option.getAttribute("aria-disabled")).toBe("false"));
    expect(createSession).not.toHaveBeenCalled();
    fireEvent.click(option);
    await waitFor(() => expect(createSession).toHaveBeenCalledOnce());
  });

  it("keeps pinned employee shortcuts active after the command menu closes", async () => {
    const id = `ws_${"a".repeat(24)}`;
    const actor = "owner@example.com";
    const roomId = `room_${"b".repeat(24)}`;
    const employeeId = `cag-${"f".repeat(24)}`;
    localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, id);
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/whoami") return Response.json({ agent: actor, auth: "access" });
      if (path === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role: "owner", version: 1, joinedAt: 1 } }] });
      if (path === `/api/workspaces/${id}/work`) return Response.json({ workspaceId: id, currentActorId: `human:${actor}`, tasks: [], truncated: false });
      if (path === "/api/palette/bots") return Response.json({ bots: [{ agentId: employeeId, actorId: `agent:${employeeId}`, name: "Talia", avatar: null, pinnedSlot: 1, preview: null, previewAt: null, roomId, threadRootId: null, state: "idle", unread: null }] });
      if (path === "/api/collaboration/rooms") return Response.json({ rooms: [{ roomId, title: "Talia room", visibility: "private" }] });
      if (path === `/api/collaboration/rooms/${roomId}`) return Response.json({ room: { roomId, title: "Talia room", visibility: "private" }, currentUserId: actor, members: [], messages: [], handoffs: [] });
      return originalFetch(url, options);
    }));
    render(<App />);
    await screen.findByRole("group", { name: "Work views" });
    fireEvent.keyDown(window, { key: "1", code: "Digit1", altKey: true, shiftKey: true });
    expect(window.location.pathname).toBe("/work/");

    fireEvent.keyDown(window, { key: "k", metaKey: true });
    await screen.findByRole("option", { name: /Talia/ });
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Search" })).toBeNull());

    fireEvent.keyDown(window, { key: "1", code: "Digit1", altKey: true, shiftKey: true });
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("employee")).toBe(employeeId));
  });

  describe("search results of a team", () => {
    const id = `ws_${"d".repeat(24)}`, actor = "owner@example.com";
    const cag = (digit: string) => `cag-${digit.repeat(24)}`;
    const roomA = `room_${"a".repeat(24)}`, roomB = `room_${"b".repeat(24)}`, taskId = `task_${"c".repeat(24)}`;
    const bot = (agentId: string, name: string) => ({ agentId, actorId: `agent:${agentId}`, name, avatar: null, pinnedSlot: null, preview: null, previewAt: null, roomId: null, threadRootId: null, state: "idle", unread: null });
    const employee = (agentId: string, name: string) => ({ id: agentId, slug: name.toLowerCase(), version: 1, config: { name, instructions: "Help." } });
    const hit = { snippet: "Zebra", updatedAt: 1 };
    const file = { chunkId: "chunk_1", sourceKind: "file", sourceId: "file_1", sourceName: "zebra.md", scope: "workspace", snippet: "Zebra" };
    const roomLink = (roomId: string) => `/threads/?workspace=${id}&room=${roomId}`;
    const address = () => window.location.pathname + window.location.search;
    const search = async (query: string, option: RegExp) => {
      fireEvent.keyDown(window, { key: "k", metaKey: true });
      // The box is made again when the employees arrive.
      await screen.findByRole("option", { name: /^Alice/ });
      fireEvent.change(screen.getByPlaceholderText("Search employees, chats, tasks, settings…"), { target: { value: query } });
      const row = await screen.findByRole("option", { name: option });
      await act(async () => { fireEvent.click(row); });
    };
    const openAt = async (start: string) => {
      localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, id);
      localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
      window.history.replaceState(null, "", start);
      const originalFetch = fetch;
      const room = (roomId: string) => ({ roomId, title: roomId === roomA ? "Alpha room" : "Zebra room", visibility: "private" });
      vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
        const path = String(url);
        if (path === "/api/whoami") return Response.json({ agent: actor, auth: "access" });
        if (path === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role: "owner", version: 1, joinedAt: 1 } }] });
        if (path === `/api/workspaces/${id}/work`) return Response.json({ workspaceId: id, currentActorId: `human:${actor}`, tasks: [{ workspaceId: id, id: taskId, roomId: "", roomTitle: "", title: "Zebra task", assigneeKind: "human", status: "todo", updatedAt: 1, version: 1 }], truncated: false });
        if (path === "/api/custom-agents") return Response.json({ agents: [employee(cag("1"), "Alice"), employee(cag("2"), "Zebra")] });
        if (path === "/api/palette/bots") return Response.json({ bots: [bot(cag("1"), "Alice"), bot(cag("2"), "Zebra")] });
        if (path.startsWith("/api/search")) return Response.json({
          chats: [{ ...hit, roomId: roomB, threadRootId: null, messageId: null, title: "Zebra room" }],
          tasks: [{ ...hit, taskId, title: "Zebra task", status: "todo", ownerId: null }],
          knowledge: [file, { ...file, chunkId: "chunk_2", sourceKind: "note", sourceId: "note_1", sourceName: "Zebra note" }],
        });
        if (path.startsWith("/api/files?")) return Response.json({ files: [
          { id: "file_0", name: "alpha.md", scope: "workspace", mime: "text/markdown", size: 5, version: 1, ingestion: { state: "done" } },
          { id: "file_1", name: "zebra.md", scope: "workspace", mime: "text/markdown", size: 5, version: 1, ingestion: { state: "done" } },
        ] });
        if (path.startsWith("/api/files/folders?")) return Response.json({ folders: [] });
        if (path === "/api/files/file_0/download" || path === "/api/files/file_1/download") return new Response(path);
        if (path === "/api/collaboration/rooms") return Response.json({ rooms: [room(roomA), room(roomB)] });
        const roomId = /^\/api\/collaboration\/rooms\/(room_[a-f0-9]{24})$/.exec(path)?.[1];
        if (roomId) return Response.json({ room: room(roomId), currentUserId: actor, members: [], messages: [], handoffs: [] });
        return originalFetch(url, options);
      }));
      render(<App />);
      await screen.findByRole("button", { name: /(· workspace|^Workspace profile)$/ });
      await waitFor(() => expect(address()).toBe(start));
    };

    const fromHome: [string, string, RegExp, string][] = [
      ["task", "zebra", /Zebra task/, `/work/?task=${taskId}`],
      ["chat with an employee", "zebra", /^Zebra,/, `/custom-agents/?employee=${cag("2")}&workspace=${id}`],
      ["chat", "zebra", /#Zebra room/, roomLink(roomB)],
      ["file", "zebra", /zebra\.md/, "/memory/?tab=files&file=file_1&scope=workspace"],
      ["note", "zebra", /Zebra note/, "/memory/?tab=notes"],
      ["setting", "notifications", /^Notifications$/, "/settings/?section=notifications"],
      ["page", "go to library", /^Go to Library$/, "/memory/?tab=library"],
    ];
    it.each(fromHome)("opens a %s result at its own address, and Back returns", async (_kind, query, option, target) => {
      await openAt("/home/");
      await search(query, option);
      await waitFor(() => expect(address()).toBe(target));
      await act(async () => {});
      expect(address()).toBe(target);
      act(() => window.history.back());
      await waitFor(() => expect(address()).toBe("/home/"));
    });

    it.each<[string, string, RegExp, string]>([
      ["a room to another room", roomLink(roomA), /#Zebra room/, roomLink(roomB)],
      ["a room to a task", roomLink(roomA), /Zebra task/, `/work/?task=${taskId}`],
      ["an employee to another employee", `/custom-agents/?employee=${cag("1")}&workspace=${id}`, /^Zebra,/, `/custom-agents/?employee=${cag("2")}&workspace=${id}`],
    ])("goes from %s, and Back returns", async (_step, start, option, target) => {
      await openAt(start);
      await search("zebra", option);
      await waitFor(() => expect(address()).toBe(target));
      act(() => window.history.back());
      await waitFor(() => expect(address()).toBe(start));
    });

    it("restores the selected file on Back and Forward within Files", async () => {
      const start = "/memory/?tab=files&file=file_0&scope=workspace";
      const target = "/memory/?tab=files&file=file_1&scope=workspace";
      await openAt(start);
      await screen.findByRole("region", { name: "alpha.md viewer" });
      await search("zebra", /zebra\.md/);
      await screen.findByRole("region", { name: "zebra.md viewer" });
      expect(address()).toBe(target);
      await act(async () => { window.history.back(); });
      await screen.findByRole("region", { name: "alpha.md viewer" });
      expect(address()).toBe(start);
      await act(async () => { window.history.forward(); });
      await screen.findByRole("region", { name: "zebra.md viewer" });
      expect(address()).toBe(target);
    });

    it("hands the chosen note and its scope to Notes", async () => {
      await openAt("/home/");
      await search("zebra", /Zebra note/);
      expect(takeLibraryTarget("notes")).toEqual({ view: "notes", id: "note_1", scope: "workspace" });
    });
  });

  it("creates one task from the new-task shortcut once the thread registry answers", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    const originalFetch = fetch;
    let answerRegistry!: () => void;
    const registry = new Promise<void>((resolve) => { answerRegistry = resolve; });
    let finish!: (response: Response) => void;
    const createSession = vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; }));
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/sessions" && options?.method === "POST") return createSession();
      if (String(url) === "/api/sessions") { await registry; return Response.json({ sessions: [], defaultSessionId: "default" }); }
      return originalFetch(url, options);
    }));
    render(<App />);
    const newTask = await screen.findByRole("button", { name: "New task" }) as HTMLButtonElement;
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/sessions", expect.not.objectContaining({ method: "POST" })));
    fireEvent.keyDown(window, { key: "O", ctrlKey: true, shiftKey: true });
    expect(createSession).not.toHaveBeenCalled();
    await act(async () => answerRegistry());
    await waitFor(() => expect(newTask.disabled).toBe(false));
    expect(createSession).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "O", ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: "O", metaKey: true, shiftKey: true });
    expect(createSession).toHaveBeenCalledOnce();
    await act(async () => finish(Response.json({ session: { id: "shortcut-thread", name: "New thread", agentName: "new-agent", updatedAt: 1 } })));
    expect(await screen.findByRole("button", { name: "Rename thread" })).toBeTruthy();
  });

  it("holds the employee sidebar's New thread until the thread registry answers", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/custom-agents/");
    const originalFetch = fetch;
    const template = EMPLOYEE_TEMPLATES.find((item) => item.id === "research")!;
    const profile = { id: "research-agent", slug: template.slug, version: 1, config: { ...template.config, harness: "opencode" } };
    let answerRegistry!: () => void;
    const registry = new Promise<void>((resolve) => { answerRegistry = resolve; });
    const createSession = vi.fn(async () => Response.json({ session: { id: "agent-thread", name: profile.config.name, agentName: "research-chat", updatedAt: 1, metadata: { customAgentId: profile.id } } }));
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/custom-agents") return Response.json({ agents: [profile] });
      if (String(url) === "/api/sessions" && options?.method === "POST") return createSession();
      if (String(url) === "/api/sessions") { await registry; return Response.json({ sessions: [], defaultSessionId: "default" }); }
      return originalFetch(url, options);
    }));
    render(<App />);
    const start = await screen.findByRole("button", { name: `New chat with ${profile.config.name}` }) as HTMLButtonElement;
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/sessions", expect.not.objectContaining({ method: "POST" })));
    expect(start.disabled).toBe(true);
    expect(start.title).toBe("Loading your threads…");
    fireEvent.click(start);
    expect(createSession).not.toHaveBeenCalled();
    await act(async () => answerRegistry());
    await waitFor(() => expect(start.disabled).toBe(false));
    expect(createSession).not.toHaveBeenCalled();
    fireEvent.click(start);
    fireEvent.click(start);
    await waitFor(() => expect(createSession).toHaveBeenCalledOnce());
  });

  it("keeps task creation disabled with a reason when the server has no thread registry", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    const originalFetch = fetch;
    const createSession = vi.fn(async () => Response.json({}));
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/sessions" && options?.method === "POST") return createSession();
      if (String(url) === "/api/sessions") return Response.json({}, { status: 404 });
      return originalFetch(url, options);
    }));
    render(<App />);
    const newTask = await screen.findByRole("button", { name: "New task" }) as HTMLButtonElement;
    await screen.findByText("Session creation is unavailable on this server.");
    expect(newTask.disabled).toBe(true);
    expect((screen.getByRole("textbox", { name: "Describe a task" }) as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(newTask);
    expect(createSession).not.toHaveBeenCalled();
  });

  it("opens run deep links in Threads", async () => {
    window.history.replaceState(null, "", "/?run=run-1");
    render(<App />);
    await screen.findByRole("textbox", { name: "Task draft" });
    expect(window.location.pathname).toBe("/threads/");
  });

  it("shows only selected team work and opens the shared chat through Threads", async () => {
    const id = `ws_${"a".repeat(24)}`;
    const actor = "owner@example.com";
    localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, id);
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/whoami") return Response.json({ agent: actor, auth: "access" });
      if (path === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role: "owner", version: 1, joinedAt: 1 } }] });
      if (path === `/api/workspaces/${id}/work`) return Response.json({ workspaceId: id, currentActorId: `human:${actor}`, tasks: [{ workspaceId: id, id: "shared-task", roomId: `room_${"b".repeat(24)}`, roomTitle: "Team room", title: "SHARED-TEAM-ONLY", assigneeKind: "human", status: "queued", updatedAt: 1 }], truncated: false });
      if (path === "/api/collaboration/rooms") return Response.json({ rooms: [] });
      return originalFetch(url, options);
    }));
    render(<App />);
    expect((await screen.findAllByText("SHARED-TEAM-ONLY")).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /(· workspace|^Workspace profile)$/ }));
    expect(screen.getByRole("menuitemradio", { name: "Design team" }).getAttribute("aria-checked")).toBe("true");
    await act(async () => { window.history.pushState(null, "", "/threads/"); window.dispatchEvent(new PopStateEvent("popstate")); });
    await screen.findByText(/Chat with your team/);
    expect(screen.queryByRole("textbox", { name: "Task draft" })).toBeNull();
    expect(fetch).toHaveBeenCalledWith("/api/collaboration/rooms", expect.objectContaining({ headers: expect.objectContaining({ "X-Shiba-Workspace": id }) }));
  });

  it.each(["owner", "member"] as const)("keeps the setup of a team on Home, with no second checklist in the menu (%s)", async (role) => {
    const id = `ws_${"a".repeat(24)}`;
    const actor = `${role}@example.com`;
    localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, id);
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    // Earlier versions saved this for a team, with the hint not seen yet.
    writeChecklist(id, { enabled: true, dismissed: false, tooltipSeen: false, done: [] });
    window.history.replaceState(null, "", "/home/");
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/whoami") return Response.json({ agent: actor, auth: "access", teamMember: role === "member" });
      if (path === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role, version: 1, joinedAt: 1 } }] });
      if (path === `/api/workspaces/${id}/start`) return Response.json({ start: {
        aiReady: false, firstResult: false, appConnected: false, hasEmployee: false, employeeAnswered: false, invited: false,
        managers: ["owner@example.com"], guidance: { instructions: false, voice: false }, starterEmployees: {},
      } });
      if (path === `/api/workspaces/${id}/work`) return Response.json({ workspaceId: id, currentActorId: `human:${actor}`, tasks: [], truncated: false });
      if (path === "/api/collaboration/rooms") return Response.json({ rooms: [] });
      return originalFetch(url, options);
    }));
    render(<App />);
    await screen.findByRole("region", { name: role === "owner" ? "Set up Design team" : "Welcome to Design team" });
    expect(screen.queryByRole("button", { name: /^Get started,/ })).toBeNull();
    expect(screen.queryByText("Your setup checklist lives here")).toBeNull();
  });

  it("does not carry personal first-task completion into a team checklist", async () => {
    const id = `ws_${"a".repeat(24)}`;
    const actor = "owner@example.com";
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    localStorage.setItem(`shiba:personal-workspace:${encodeURIComponent(actor)}`, "1");
    window.history.replaceState(null, "", "/threads/");
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/whoami") return Response.json({ agent: actor, auth: "better-auth" });
      if (path === "/api/onboarding/progress") {
        return Response.json({
          revision: 1, currentStep: "channels", dismissedAt: 1, activatedAt: null,
          connectionVerifiedAt: null, firstSuccessfulRunAt: 1, acceptedArtifactAt: null,
          draftTaskId: null, draftTask: null,
          evidence: { connectedProvider: false, successfulRun: true, acceptedDeliverable: false },
        });
      }
      if (path === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role: "owner", version: 1, joinedAt: 1 } }] });
      if (path === `/api/workspaces/${id}/work`) return Response.json({ workspaceId: id, currentActorId: `human:${actor}`, tasks: [], truncated: false });
      if (path === "/api/collaboration/rooms") return Response.json({ rooms: [] });
      return originalFetch(url, options);
    }));
    render(<App />);

    await waitFor(() => expect(readChecklist(actor).done).toContain("first-task"));
    fireEvent.click(screen.getByRole("button", { name: /(· workspace|^Workspace profile)$/ }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Design team" }));
    await screen.findByText(/Chat with your team/);
    expect(readChecklist(id).done).not.toContain("first-task");
  });

  it("opens a private chat from the employee list of a team, survives a reload and Back, and still makes a room on request", async () => {
    const id = `ws_${"a".repeat(24)}`, employeeId = `cag-${"1".repeat(24)}`, roomId = `room_${"b".repeat(24)}`;
    const actor = "owner@example.com";
    localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, id);
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/custom-agents/");
    const membership = { workspaceId: id, userId: actor, role: "owner", version: 1, joinedAt: 1 };
    const workspace = { workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership };
    const posts: string[] = [];
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/whoami") return Response.json({ agent: actor, auth: "access" });
      if (path === "/api/workspaces") return Response.json({ workspaces: [workspace] });
      if (path === `/api/workspaces/${id}`) return Response.json({ workspace: { ...workspace, members: [membership], invitations: [] } });
      if (path === "/api/custom-agents") return Response.json({ agents: [{ id: employeeId, slug: "ledger", version: 1, config: { name: "Ledger", instructions: "Reconcile." } }] });
      if (path.endsWith("/access")) return Response.json({ level: "manage", grants: [] });
      if (path === "/api/org/model-keys/settings") return Response.json({ settings: { configured: false, provider: null, model: null, backgroundModel: null, dailyReplyLimit: 300, repliesToday: 0, keys: [] } });
      if (path.includes("/runtime/state")) return Response.json({ conversationId: "default", messages: [], memories: [], executions: [] });
      if (options?.method === "POST" && path.startsWith("/api/collaboration/rooms")) {
        posts.push(path);
        return Response.json({ room: { roomId } });
      }
      return originalFetch(url, options);
    }));
    const chatAddress = `/custom-agents/?employee=${employeeId}&workspace=${id}`;
    const address = () => window.location.pathname + window.location.search;
    const first = render(<App />);
    const press = async (name: string) => {
      const button = await screen.findByRole("button", { name });
      await waitFor(() => expect(button).toBeEnabled());
      fireEvent.click(button);
    };
    fireEvent.click(await screen.findByRole("link", { name: /^Ledger/ }));
    expect(await screen.findByText(/^This chat is for questions and drafts\. Only you can see it/)).toBeTruthy();
    expect(address()).toBe(chatAddress);
    expect(posts).toEqual([]);

    first.unmount();
    const reloaded = render(<App />);
    expect(await screen.findByText(/^This chat is for questions and drafts\. Only you can see it/)).toBeTruthy();
    expect(address()).toBe(chatAddress);
    act(() => window.history.back());
    expect(await screen.findByRole("link", { name: /^Ledger/ })).toBeTruthy();
    expect(address()).toBe("/custom-agents/");
    act(() => window.history.forward());

    await press("Connect an AI key");
    expect(await screen.findByRole("heading", { name: "AI for this workspace" })).toBeTruthy();
    act(() => window.history.back());

    const more = await screen.findByRole("button", { name: "More actions for Ledger" });
    more.focus();
    await act(async () => { fireEvent.keyDown(more, { key: "ArrowDown" }); });
    const room = await screen.findByRole("menuitem", { name: "New chat" });
    await waitFor(() => expect(room.hasAttribute("data-disabled")).toBe(false));
    await act(async () => { fireEvent.click(room); });
    await waitFor(() => expect(posts).toEqual(["/api/collaboration/rooms", `/api/collaboration/rooms/${roomId}/agents`]));
    await waitFor(() => expect(window.location.pathname).toBe("/threads/"));
    reloaded.unmount();
  }, 20_000);

  it("opens the workspace creation form from the workspace menu while a team is selected", async () => {
    const id = `ws_${"a".repeat(24)}`;
    const otherId = `ws_${"b".repeat(24)}`;
    const actor = "owner@example.com";
    localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, id);
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    const summary = (workspaceId: string, name: string) => ({ workspaceId, name, version: 1, createdAt: 1, membership: { workspaceId, userId: actor, role: "owner" as const, version: 1, joinedAt: 1 } });
    const detail = (workspaceId: string, name: string) => {
      const item = summary(workspaceId, name);
      return { workspace: { workspaceId, name, version: 1, createdAt: 1, membership: item.membership, members: [item.membership], invitations: [] } };
    };
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/whoami") return Response.json({ agent: actor, auth: "access" });
      if (path === "/api/workspaces") return Response.json({ workspaces: [summary(id, "Design team"), summary(otherId, "Beta team")] });
      if (path === `/api/workspaces/${id}`) return Response.json(detail(id, "Design team"));
      if (path === `/api/workspaces/${otherId}`) return Response.json(detail(otherId, "Beta team"));
      if (path === `/api/workspaces/${id}/work`) return Response.json({ workspaceId: id, currentActorId: `human:${actor}`, tasks: [], truncated: false });
      if (path === `/api/workspaces/${otherId}/work`) return Response.json({ workspaceId: otherId, currentActorId: `human:${actor}`, tasks: [], truncated: false });
      return originalFetch(url, options);
    }));
    render(<App />);

    await screen.findByRole("group", { name: "Work views" });
    fireEvent.click(await screen.findByRole("button", { name: /(· workspace|^Workspace profile)$/ }));
    expect(screen.getByRole("menuitemradio", { name: "Design team" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("menuitem", { name: "Create workspace" }));

    await screen.findByRole("heading", { name: "Create a team workspace" });
    expect(screen.getByRole("button", { name: "Create workspace" })).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /(· workspace|^Workspace profile)$/ }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Beta team" }));
    await screen.findByRole("heading", { name: "Beta team" });
    expect(screen.queryByRole("heading", { name: "Create a team workspace" })).toBeNull();
  });

  describe("the way into a team", () => {
    const id = `ws_${"a".repeat(24)}`;
    const start = { aiReady: false, firstResult: false, appConnected: false, hasEmployee: false, employeeAnswered: false, invited: false, managers: ["owner@example.com"], guidance: { instructions: false, voice: false }, starterEmployees: {} };
    function openTeam(role: "owner" | "member", path: string, { noAnswer = false, ...props }: ComponentProps<typeof App> & { noAnswer?: boolean } = {}) {
      const actor = `${role}@example.com`;
      localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, id);
      localStorage.setItem(teamStartKey(id, actor), JSON.stringify({ hidden: true }));
      window.history.replaceState(null, "", path);
      const originalFetch = fetch;
      vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
        const address = String(url);
        if (address === "/api/whoami" && noAnswer) { noAnswer = false; return Response.json({ error: "Down" }, { status: 500 }); }
        if (address === "/api/whoami") return Response.json({ agent: actor, auth: "better-auth", teamMember: role === "member" });
        if (address === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role, version: 1, joinedAt: 1 } }] });
        if (address === `/api/workspaces/${id}/start`) return Response.json({ start });
        if (address === `/api/workspaces/${id}/work`) return Response.json({ workspaceId: id, currentActorId: `human:${actor}`, tasks: [], truncated: false });
        if (address === "/api/collaboration/rooms") return Response.json({ rooms: [] });
        return originalFetch(url, options);
      }));
      render(<App {...props} />);
    }

    it.each([["Get started", "owner"], ["Get started", "member"], ["Open setup guide", "owner"], ["Open setup guide", "member"]] as const)("opens Home and brings the hidden card back from %s (%s)", async (entry, role) => {
      openTeam(role, "/work/");
      await screen.findByRole("group", { name: "Work views" });
      if (entry === "Get started") {
        fireEvent.click(await screen.findByRole("button", { name: /(· workspace|^Workspace profile)$/ }));
        fireEvent.click(screen.getByRole("menuitem", { name: entry }));
      } else {
        fireEvent.click(await screen.findByRole("button", { name: "Search" }));
        fireEvent.click(await screen.findByRole("option", { name: entry }));
      }
      await screen.findByRole("region", { name: role === "owner" ? "Set up Design team" : "Welcome to Design team" });
      expect(window.location.pathname).toBe("/home/");
    });

    it.each([["an owner", "owner"], ["a member", "member"]] as const)("starts %s on Home after a sign-in at the bare address", async (_name, role) => {
      openTeam(role, "/app/", { signedInHere: true });
      expect(await screen.findByRole("heading", { level: 1, name: /^Good / })).toBeTruthy();
      expect(window.location.pathname).toBe("/home/");
    });

    it("starts on Home at the bare address when the first session check fails", async () => {
      openTeam("owner", "/app/", { noAnswer: true });
      fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
      expect(await screen.findByRole("heading", { level: 1, name: /^Good / })).toBeTruthy();
      expect(window.location.pathname).toBe("/home/");
    });
  });

  it("uses workspace actor IDs to assign and edit a team task with employee profiles", async () => {
    const workspaceId = `ws_${"a".repeat(24)}`;
    const actor = "owner@example.com";
    const builder = { id: `cag-${"b".repeat(24)}`, slug: "builder", version: 1, config: { name: "Builder", instructions: "Build.", harness: "opencode" } };
    const reviewer = { id: `cag-${"c".repeat(24)}`, slug: "reviewer", version: 1, config: { name: "Reviewer", instructions: "Review.", harness: "opencode" } };
    const builderActor = `agent:${builder.id}`;
    const reviewerActor = `agent:${reviewer.id}`;
    const workPath = `/api/workspaces/${workspaceId}/work`;
    const task = { id: `task_${"d".repeat(24)}`, workspaceId, roomId: "", roomTitle: "", title: "Ship the release", status: "todo", updatedAt: 1, assigneeKind: "agent", assigneeActorId: builderActor, ownerId: builderActor };
    const createTask = vi.fn((body: unknown) => {
      const ownerId = (body as { ownerId?: string }).ownerId;
      return ownerId === builderActor ? Response.json({ task }, { status: 201 }) : Response.json({ error: "Invalid actor ID" }, { status: 400 });
    });
    const editTask = vi.fn((body: { patch: { reviewerId: string } }) => Response.json({ task: { ...task, reviewerId: body.patch.reviewerId } }));
    localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, workspaceId);
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/whoami") return Response.json({ agent: actor, auth: "access" });
      if (path === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId, userId: actor, role: "owner", version: 1, joinedAt: 1 } }] });
      if (path === "/api/custom-agents" && new Headers(options?.headers).get("X-Shiba-Workspace") === workspaceId) return Response.json({ agents: [builder, reviewer] });
      if (path === workPath) {
        return options?.method === "POST" ? createTask(JSON.parse(String(options.body))) : Response.json({ workspaceId, currentActorId: `human:${actor}`, tasks: [], truncated: false });
      }
      if (path === `${workPath}/${task.id}` && options?.method === "PATCH") return editTask(JSON.parse(String(options.body)));
      return originalFetch(url, options);
    }));
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "Assignee" }));
    fireEvent.click(await screen.findByRole("button", { name: "Builder" }));
    const title = screen.getByRole("textbox", { name: "Describe a task" });
    fireEvent.change(title, { target: { value: task.title } });
    fireEvent.keyDown(title, { key: "Enter" });
    await waitFor(() => expect(createTask).toHaveBeenCalledExactlyOnceWith({ title: task.title, status: "todo", priority: "medium", ownerId: builderActor }));
    await waitFor(() => expect(title).toHaveProperty("value", ""));

    const list = screen.getByRole("region", { name: "List view" });
    const rowTitle = within(list).getByRole("button", { name: /^Ship the release\b/ });
    const row = rowTitle.closest("[role='row']");
    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getByRole("button", { name: "Owner of Ship the release: Builder" })).toBeTruthy();
    fireEvent.click(rowTitle);
    const detail = await screen.findByRole("complementary", { name: "Task details" });
    expect(within(detail).getByRole("combobox", { name: "Owner" })).toHaveProperty("value", builderActor);
    const reviewerSelect = within(detail).getByRole("combobox", { name: "Reviewer" });
    const reviewerOption = within(reviewerSelect).getByRole<HTMLOptionElement>("option", { name: "Reviewer" });
    fireEvent.change(reviewerSelect, { target: { value: reviewerOption.value } });
    await waitFor(() => expect(editTask).toHaveBeenCalledExactlyOnceWith({ patch: { reviewerId: reviewerActor } }));
  });

  it.each([
    ["without a room opens the first room of that workspace", "member", null],
    ["to a workspace of other people says so", "stranger", "You are not a member of the workspace in this link."],
    ["with a broken room says so", "broken", "The address is not complete, or a part of it is wrong."],
  ])("a workspace link %s", async (_name, link, problem) => {
    const mine = `ws_${"a".repeat(24)}`;
    const actor = "owner@example.com";
    const roomId = `room_${"b".repeat(24)}`;
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, mine);
    window.history.replaceState(null, "", `/threads/?workspace=${link === "stranger" ? `ws_${"9".repeat(24)}` : mine}${link === "broken" ? "&room=broken" : ""}`);
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/whoami") return Response.json({ agent: actor, auth: "access" });
      if (path === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: mine, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: mine, userId: actor, role: "owner", version: 1, joinedAt: 1 } }] });
      if (path === "/api/collaboration/rooms") return Response.json({ rooms: [{ roomId, title: "Room A", visibility: "private" }] });
      if (path === `/api/collaboration/rooms/${roomId}`) return Response.json({ room: { roomId, title: "Room A", visibility: "private" }, currentUserId: actor, members: [], messages: [], handoffs: [] });
      return originalFetch(url, options);
    }));
    render(<App />);
    if (problem) {
      await screen.findByRole("heading", { name: "This link does not open" });
      expect(screen.getByText(new RegExp(`^${problem}`))).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Open Design team" }));
    }
    await screen.findByRole("heading", { name: "Room A" });
    await waitFor(() => expect(window.location.search).toBe(`?workspace=${mine}&room=${roomId}`));
  });

  it("returns to a linked room after selecting another room in legacy Collaboration", async () => {
    const id = `ws_${"a".repeat(24)}`;
    const actor = "owner@example.com";
    const roomA = `room_${"b".repeat(24)}`;
    const roomB = `room_${"c".repeat(24)}`;
    const linkedPath = `/threads/?workspace=${id}&room=${roomA}`;
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", linkedPath);
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/whoami") return Response.json({ agent: actor, auth: "access" });
      if (path === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role: "owner", version: 1, joinedAt: 1 } }] });
      if (path === "/api/collaboration/rooms") return Response.json({ rooms: [
        { roomId: roomA, title: "Room A", visibility: "private" },
        { roomId: roomB, title: "Room B", visibility: "private" },
      ] });
      if (path === `/api/collaboration/rooms/${roomA}` || path === `/api/collaboration/rooms/${roomB}`) {
        const roomId = path.endsWith(roomA) ? roomA : roomB;
        return Response.json({ room: { roomId, title: roomId === roomA ? "Room A" : "Room B", visibility: "private" }, currentUserId: actor, members: [], messages: [], handoffs: [] });
      }
      return originalFetch(url, options);
    }));

    render(<App />);
    await screen.findByRole("heading", { name: "Room A" });
    // No menu lists the older address, because Chats opens the same page. The address itself still works.
    expect(screen.queryByRole("button", { name: "Group chats" })).toBeNull();
    act(() => {
      window.history.pushState(null, "", "/threads/?tab=collaboration");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await screen.findByRole("button", { name: /Room B Private/ });
    expect(window.location.search).toBe("?tab=collaboration");
    fireEvent.click(screen.getByRole("button", { name: /Room B Private/ }));
    await screen.findByRole("heading", { name: "Room B" });

    await act(async () => { window.history.back(); });
    await waitFor(() => expect(window.location.pathname + window.location.search).toBe(linkedPath));
    act(() => window.dispatchEvent(new PopStateEvent("popstate")));
    await screen.findByRole("heading", { name: "Room A" });
    expect(screen.queryByRole("heading", { name: "Room B" })).toBeNull();
    expect(window.location.pathname + window.location.search).toBe(linkedPath);
  });

  it("preserves a linked room in history through Settings and legacy Collaboration", async () => {
    const id = `ws_${"a".repeat(24)}`;
    const actor = "owner@example.com";
    const roomA = `room_${"b".repeat(24)}`;
    const roomB = `room_${"c".repeat(24)}`;
    const linkedPath = `/threads/?workspace=${id}&room=${roomA}`;
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", linkedPath);
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/whoami") return Response.json({ agent: actor, auth: "access" });
      if (path === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role: "owner", version: 1, joinedAt: 1 } }] });
      if (path === "/api/collaboration/rooms") return Response.json({ rooms: [
        { roomId: roomA, title: "Room A", visibility: "private" },
        { roomId: roomB, title: "Room B", visibility: "private" },
      ] });
      if (path === `/api/collaboration/rooms/${roomA}` || path === `/api/collaboration/rooms/${roomB}`) {
        const roomId = path.endsWith(roomA) ? roomA : roomB;
        return Response.json({ room: { roomId, title: roomId === roomA ? "Room A" : "Room B", visibility: "private" }, currentUserId: actor, members: [], messages: [], handoffs: [] });
      }
      return originalFetch(url, options);
    }));

    render(<App />);
    await screen.findByRole("heading", { name: "Room A" });
    await openSettingsFromAccountMenu();
    await waitFor(() => expect(window.location.pathname).toBe("/settings/"));
    expect(window.location.search).toMatch(/^\?section=/);
    await act(async () => { window.history.pushState(null, "", "/threads/?tab=collaboration"); window.dispatchEvent(new PopStateEvent("popstate")); });
    await waitFor(() => expect(window.location.pathname).toBe("/threads/"));
    fireEvent.click(screen.getByRole("button", { name: /Room B Private/ }));
    await screen.findByRole("heading", { name: "Room B" });

    await act(async () => { window.history.back(); });
    await waitFor(() => expect(window.location.pathname).toBe("/settings/"));
    act(() => window.dispatchEvent(new PopStateEvent("popstate")));
    await act(async () => { window.history.back(); });
    await waitFor(() => expect(window.location.pathname + window.location.search).toBe(linkedPath));
    act(() => window.dispatchEvent(new PopStateEvent("popstate")));
    await screen.findByRole("heading", { name: "Room A" });
    expect(screen.queryByRole("heading", { name: "Room B" })).toBeNull();
  });

  it("keeps the selected room and URL in sync after a directory refresh", async () => {
    const id = `ws_${"a".repeat(24)}`;
    const actor = "owner@example.com";
    const roomA = `room_${"b".repeat(24)}`;
    const roomB = `room_${"c".repeat(24)}`;
    const workspaceResponse = { workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1,
      membership: { workspaceId: id, userId: actor, role: "owner", version: 1, joinedAt: 1 } }] };
    let workspaceReads = 0;
    let finishRefresh!: (response: Response) => void;
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", `/threads/?workspace=${id}&room=${roomA}`);
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/whoami") return Response.json({ agent: actor, auth: "access" });
      if (path === "/api/workspaces") {
        workspaceReads++;
        return workspaceReads === 1 ? Response.json(workspaceResponse) : new Promise<Response>((resolve) => { finishRefresh = resolve; });
      }
      if (path === "/api/collaboration/rooms") return Response.json({ rooms: [
        { roomId: roomA, title: "Room A", visibility: "private" },
        { roomId: roomB, title: "Room B", visibility: "private" },
      ] });
      if (path === `/api/collaboration/rooms/${roomA}` || path === `/api/collaboration/rooms/${roomB}`) {
        const roomId = path.endsWith(roomA) ? roomA : roomB;
        return Response.json({ room: { roomId, title: roomId === roomA ? "Room A" : "Room B", visibility: "private" }, currentUserId: actor, members: [], messages: [], handoffs: [] });
      }
      return originalFetch(url, options);
    }));

    render(<App />);
    await screen.findByRole("heading", { name: "Room A" });
    act(() => window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(workspaceReads).toBe(2));
    fireEvent.click(screen.getByRole("button", { name: /Room B Private/ }));
    await screen.findByRole("heading", { name: "Room B" });
    expect(new URLSearchParams(window.location.search).get("room")).toBe(roomA);

    await act(async () => finishRefresh(Response.json(workspaceResponse)));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("room")).toBe(roomB));
    expect(screen.getByRole("heading", { name: "Room B" })).toBeTruthy();
  });

  it("opens Work with the cursor in the task box for New task in a team", async () => {
    const id = `ws_${"a".repeat(24)}`;
    const actor = "owner@example.com";
    localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, id);
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/work/?view=organization");
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/whoami") return Response.json({ agent: actor, auth: "access" });
      if (path === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role: "owner", version: 1, joinedAt: 1 } }] });
      if (path === `/api/workspaces/${id}/work`) return Response.json({ workspaceId: id, currentActorId: `human:${actor}`, tasks: [], truncated: false });
      if (path === "/api/collaboration/rooms") return Response.json({ rooms: [] });
      return originalFetch(url, options);
    }));
    render(<App />);
    // Organization has no task box, so New task goes to the list.
    await screen.findByRole("region", { name: "Organization view" });
    for (const leave of [false, true]) {
      if (leave) {
        await act(async () => { window.history.pushState(null, "", "/threads/"); window.dispatchEvent(new PopStateEvent("popstate")); });
        await screen.findByText(/Chat with your team/);
      }
      fireEvent.keyDown(window, { key: "k", metaKey: true });
      fireEvent.click(within(await screen.findByRole("group", { name: "Actions" })).getByText("New task…").closest<HTMLElement>("[role='option']")!);
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Describe a task" })));
      expect(window.location.pathname).toBe("/work/");
      expect(window.location.search).not.toContain("organization");
      expect(screen.queryByRole("dialog", { name: "Search" })).toBeNull();
    }
  });

  it("does not render personal session titles in Work when a team workspace is selected", async () => {
    const id = `ws_${"a".repeat(24)}`;
    const actor = "owner@example.com";
    localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, id);
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/whoami") return Response.json({ agent: actor, auth: "access" });
      if (path === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role: "owner", version: 1, joinedAt: 1 } }] });
      if (path === "/api/sessions") return Response.json({ sessions: [{ id: "personal-sess-1", name: "Personal Private Secret Session", agentName: "agent-1", updatedAt: 1 }] });
      if (path === `/api/workspaces/${id}/work`) return Response.json({ workspaceId: id, currentActorId: `human:${actor}`, tasks: [], truncated: false });
      return originalFetch(url, options);
    }));
    render(<App />);
    await screen.findByRole("group", { name: "Work views" });
    expect(screen.queryByText("Personal Private Secret Session")).toBeNull();
    expect(screen.queryByText("Default Session")).toBeNull();
  });

  it("renders Settings as a page with the section in the URL and returns with Back to app", async () => {
    window.history.replaceState(null, "", "/settings/?section=account");
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Back to app" }));
    await screen.findByRole("heading", { level: 1, name: "Agents" });
    expect(window.location.pathname).toBe("/custom-agents/");
    await openSettingsFromAccountMenu();
    await screen.findByRole("button", { name: "Back to app" });
    expect(window.location.pathname).toBe("/settings/");
    expect(window.location.search).toContain("section=");
  });

  it("opens the new hire conversation, preselects them in Tool policy, and keeps later visits on the default employee", async () => {
    window.history.replaceState(null, "", "/custom-agents/");
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    const builder = { id: "cag-builder", slug: "builder", version: 1, config: { name: "Builder", instructions: "Build.", harness: "opencode" } };
    const scout = { id: "cag-scout", slug: "scout", version: 1, config: { name: "Scout", instructions: "Review the supplied data.", harness: "opencode" } };
    let hired = false;
    const scoutThreadId = "12121212-1212-4212-8212-121212121212";
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (/^\/api\/employee-tools\/[^/]+\/policy$/.test(path)) return Response.json({ grants: [], toolScopes: [] });
      if (path === "/api/sessions" && options?.method === "POST") return Response.json({ session: { id: scoutThreadId, name: scout.config.name, agentName: "scout-agent", updatedAt: 1, metadata: { customAgentId: scout.id } } });
      if (path === "/api/v1/employees") return Response.json({ agents: hired ? [builder, scout] : [builder] });
      if (path !== "/api/custom-agents") return originalFetch(url, options);
      if (options?.method === "POST") {
        hired = true;
        return Response.json({ agent: scout }, { status: 201 });
      }
      return Response.json({ agents: hired ? [builder, scout] : [builder] });
    }));
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "Agents" });
    const builderNewThread = await screen.findByRole("button", { name: `New chat with ${builder.config.name}` }) as HTMLButtonElement;
    await waitFor(() => expect(builderNewThread.disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Hire employee" }));
    fireEvent.click(await screen.findByRole("button", { name: "More options" }));
    const name = screen.getByLabelText("Name");
    expect(document.activeElement).toBe(name);
    fireEvent.change(name, { target: { value: scout.config.name } });
    fireEvent.change(screen.getByLabelText("Instructions"), { target: { value: scout.config.instructions } });
    fireEvent.click(screen.getByRole("button", { name: "Create employee" }));
    await waitFor(() => expect(hired).toBe(true));
    expect(await screen.findByRole("button", { name: "Rename thread" })).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Show details panel" }));
    const detailsPanel = await screen.findByRole("complementary", { name: "Employee details" });
    fireEvent.click(await within(detailsPanel).findByRole("button", { name: /^Tools/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Open What it may do" }));
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Employee" })).toHaveProperty("value", scout.id));

    await act(async () => {
      window.history.pushState(null, "", "/custom-agents/");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    fireEvent.click(await screen.findByRole("button", { name: "What it may do" }));
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Employee" })).toHaveProperty("value", builder.id));
  }, 15_000);

  it("shows a new hire's own message box before the list of employees comes back", async () => {
    window.history.replaceState(null, "", "/custom-agents/");
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    const scout = { id: "cag-scout", slug: "scout", version: 1, config: { name: "Scout", instructions: "Review the supplied data.", harness: "opencode" } };
    let hired = false;
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/sessions" && options?.method === "POST") return Response.json({ session: { id: "12121212-1212-4212-8212-121212121212", name: "Scout", agentName: "scout-agent", updatedAt: 1, metadata: { customAgentId: scout.id } } });
      if (path !== "/api/custom-agents") return originalFetch(url, options);
      if (options?.method === "POST") {
        hired = true;
        return Response.json({ agent: scout }, { status: 201 });
      }
      return hired ? new Promise<Response>(() => {}) : Response.json({ agents: [] });
    }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Hire employee" }));
    fireEvent.click(await screen.findByRole("button", { name: "More options" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Scout" } });
    fireEvent.change(screen.getByLabelText("Instructions"), { target: { value: scout.config.instructions } });
    fireEvent.click(screen.getByRole("button", { name: "Create employee" }));
    await screen.findByRole("button", { name: "Rename thread" });
    expect(screen.getByRole("textbox", { name: "Runtime message" })).toBeTruthy();
    expect(screen.queryByRole("form", { name: "Chat composer" })).toBeNull();
  });

  it("lists the Agents pages beside the personal landing", async () => {
    window.history.replaceState(null, "", "/");
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    render(<App />);
    const directory = await screen.findByRole("navigation", { name: "Agents pages" });
    expect(within(directory).getByRole("button", { name: "What it may do" })).toBeTruthy();
    expect(within(directory).getByRole("button", { name: "Chief of staff" })).toBeTruthy();
  });

  it("switches destinations with Alt+number shortcuts", async () => {
    window.history.replaceState(null, "", "/");
    render(<App />);
    await screen.findByText(/What should Shiba work on\?/);
    fireEvent.keyDown(window, { key: "2", code: "Digit2", altKey: true });
    await waitFor(() => expect(window.location.pathname).toBe("/threads/"));
  });

  it("keeps each Alt+number shortcut on its page", async () => {
    window.history.replaceState(null, "", "/threads/");
    render(<App />);
    await screen.findByRole("complementary", { name: "Primary Left Rail" });
    const rail = within(screen.getByRole("navigation", { name: "Workspace areas" }));
    for (const [digit, path] of [["3", "/work/"], ["7", "/settings/"]] as const) {
      fireEvent.keyDown(window, { key: digit, code: `Digit${digit}`, altKey: true });
      await waitFor(() => expect(window.location.pathname).toBe(path));
      expect(rail.getByRole("button", { name: "Agents" }).getAttribute("aria-current")).toBeNull();
    }
    pressArea(1);
    await waitFor(() => expect(rail.getByRole("button", { name: "Agents" }).getAttribute("aria-current")).not.toBeNull());
    pressArea(4);
    await waitFor(() => expect(window.location.pathname).toBe("/memory/"));
  });

  it("offers no way to Automations in a team by menu, phone drawer, shortcut or search", async () => {
    showPhoneScreen();
    const id = `ws_${"d".repeat(24)}`, actor = "owner@example.com";
    window.history.replaceState(null, "", "/work/");
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/whoami") return Response.json({ agent: actor, auth: "access" });
      if (path === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role: "owner", version: 1, joinedAt: 1 } }] });
      return originalFetch(url, options);
    }));
    localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, id);
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    render(<App />);
    const areas = within(await screen.findByRole("navigation", { name: "Workspace areas" }));
    fireEvent.click(await areas.findByRole("button", { name: "More" }));
    expect(await screen.findByRole("menuitem", { name: "All tasks" })).toBeTruthy();
    for (const role of ["button", "menuitem"]) expect(screen.queryByRole(role, { name: "Automations" })).toBeNull();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    fireEvent.keyDown(window, { key: "6", code: "Digit6", altKey: true });
    expect(window.location.pathname + window.location.search).not.toContain("automations");
    await openPhoneMenu();
    const drawer = within(await screen.findByRole("dialog", { name: "Workspace navigation" }));
    expect(drawer.getByRole("button", { name: "All tasks" })).toBeTruthy();
    expect(drawer.queryByRole("button", { name: "Automations" })).toBeNull();
    fireEvent.click(drawer.getByRole("button", { name: "Close menu" }));
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText("Go to Library")).toBeTruthy();
    expect(screen.getByText("Go to Files")).toBeTruthy();
    expect(screen.queryByText("Go to Automations")).toBeNull();
  });

  it("shows no personal sessions beside a team's chats", async () => {
    const id = `ws_${"e".repeat(24)}`, actor = "owner@example.com";
    window.history.replaceState(null, "", "/threads/");
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/whoami") return Response.json({ agent: actor, auth: "access" });
      if (path === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role: "owner", version: 1, joinedAt: 1 } }] });
      if (path === "/api/collaboration/rooms") return Response.json({ rooms: [] });
      if (path === "/api/sessions") return Response.json({ sessions: [{ id: "personal-1", name: "Personal secret plan", agentName: "agent-a", updatedAt: 2 }, { id: "personal-2", name: "Private budget notes", agentName: "agent-b", updatedAt: 1 }] });
      return originalFetch(url, options);
    }));
    localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, id);
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /(· workspace|^Workspace profile)$/ }));
    await waitFor(() => expect(screen.getByRole("menuitemradio", { name: "Design team" }).getAttribute("aria-checked")).toBe("true"));
    // A team's chats are listed in the page itself, so there is no second list beside it.
    await waitFor(() => { for (const name of ["Agents", "Chats"]) expect(screen.queryByRole("complementary", { name })).toBeNull(); });
    expect(screen.queryByText("Recents")).toBeNull();
    expect(screen.queryByText("Personal secret plan")).toBeNull();
    expect(screen.queryByText("Private budget notes")).toBeNull();
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url) === "/api/sessions")).toBe(false);
  });

  it("shows Review publication on the Pull requests view for a pending pr_publish approval", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/diff/");
    const originalFetch = fetch;
    const run = { runId: "run-pub", task: "Ship the fix", status: "completed", repoUrl: "https://github.com/acme/shop", sandboxId: "s", baseBranch: "main", publishPullRequest: false, generation: 1, createdAt: 1, updatedAt: 2, diff: "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-a\n+b\n" };
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path.startsWith("/api/runs")) return Response.json({ runs: [run] });
      if (path === "/api/approvals") return Response.json({ approvals: [{ approvalId: "pr-publish:run-pub", threadKey: "t", status: "pending", kind: "pr_publish", task: "Publish", createdAt: 1, payload: { repoUrl: "https://github.com/acme/shop", baseBranch: "main", runId: "run-pub", sha256: "abc", bytes: 1, fileCount: 1 } }], decided: [] });
      return originalFetch(url, options);
    }));
    render(<App />);
    await screen.findByRole("button", { name: /Review publication/ });
  });

  describe("employee workspace navigation", () => {
    const employee = { id: `cag-${"f".repeat(24)}`, slug: "finance-auditor", version: 1, config: { name: "Finance Auditor", instructions: "Review supplied records.", harness: "opencode", roleTemplateId: "finance" } };
    const stub = () => {
      const originalFetch = fetch;
      localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
      vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
        const path = String(url);
        if (path === "/api/whoami") return Response.json({ agent: "owner@example.com", auth: "access" });
        if (path === "/api/workspaces") return Response.json({ workspaces: [] });
        if (path.startsWith("/api/custom-agents")) return Response.json({ agents: [employee] });
        return originalFetch(url, options);
      }));
    };
    const workUrl = `/custom-agents/?employee=${employee.id}&section=work`;
    const stubEmployeeEdit = (error?: string) => {
      let saved = employee;
      const write = vi.fn((options: RequestInit) => {
        if (error) return Response.json({ error }, { status: 400 });
        const { config } = JSON.parse(String(options.body)) as { config: typeof employee.config };
        saved = { ...saved, config, version: saved.version + 1 };
        return Response.json({ agent: saved });
      });
      const originalFetch = fetch;
      localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
      vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
        const path = String(url);
        if (path === "/api/whoami") return Response.json({ agent: "owner@example.com", auth: "access" });
        if (path === "/api/workspaces") return Response.json({ workspaces: [] });
        if (path === `/api/custom-agents/${employee.id}` && options?.method === "PATCH") return write(options);
        if (path.startsWith("/api/custom-agents")) return Response.json({ agents: [saved] });
        return originalFetch(url, options);
      }));
      return write;
    };
    const openEmployeeEditor = async () => {
      const trigger = await screen.findByRole("button", { name: "More actions for Finance Auditor" });
      trigger.focus();
      await act(async () => { fireEvent.keyDown(trigger, { key: "ArrowDown" }); });
      await act(async () => { fireEvent.click(screen.getByRole("menuitem", { name: "Edit profile" })); });
      return await screen.findByRole("textbox", { name: "Name" }) as HTMLInputElement;
    };
    const currentAddress = () => window.location.pathname + window.location.search;
    it("keeps the Work address while editing, returns to it with the saved version, and reloads it", async () => {
      window.history.replaceState(null, "", workUrl);
      const write = stubEmployeeEdit();
      const view = render(<App />);
      const input = await openEmployeeEditor();
      expect(currentAddress()).toBe(workUrl);
      fireEvent.change(input, { target: { value: "Updated Auditor" } });
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
      await screen.findByRole("heading", { name: "Updated Auditor" });
      expect(write).toHaveBeenCalledOnce();
      expect(JSON.parse(String(write.mock.calls[0]?.[0].body)).expectedVersion).toBe(employee.version);
      expect(screen.getByRole("link", { name: "Tasks" }).getAttribute("aria-current")).toBe("page");
      expect(currentAddress()).toBe(workUrl);
      view.unmount();
      render(<App />);
      await screen.findByRole("heading", { name: "Updated Auditor" });
      expect(screen.getByRole("link", { name: "Tasks" }).getAttribute("aria-current")).toBe("page");
    });
    it("returns to the same section on Cancel and discards only the unsaved edit", async () => {
      window.history.replaceState(null, "", workUrl);
      const write = stubEmployeeEdit();
      render(<App />);
      const input = await openEmployeeEditor();
      fireEvent.change(input, { target: { value: "Discard this name" } });
      fireEvent.click(screen.getByRole("button", { name: /^Cancel$/ }));
      await screen.findByRole("heading", { name: "Finance Auditor" });
      expect(currentAddress()).toBe(workUrl);
      expect(screen.getByRole("link", { name: "Tasks" }).getAttribute("aria-current")).toBe("page");
      expect((await openEmployeeEditor()).value).toBe("Finance Auditor");
      expect(write).not.toHaveBeenCalled();
    });
    it("keeps validation errors and the draft in the form at the same address", async () => {
      window.history.replaceState(null, "", workUrl);
      const write = stubEmployeeEdit("Choose an active reporting manager.");
      render(<App />);
      const input = await openEmployeeEditor();
      fireEvent.change(input, { target: { value: "Draft Auditor" } });
      await waitFor(() => expect(input.value).toBe("Draft Auditor"));
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
      await screen.findByText("Choose an active reporting manager.");
      expect(input.value).toBe("Draft Auditor");
      expect(currentAddress()).toBe(workUrl);
      expect(write).toHaveBeenCalledOnce();
      expect(JSON.parse(String(write.mock.calls[0]?.[0].body)).config.name).toBe("Draft Auditor");
    });
    it("uses Back to dismiss the editor before going back to the roster", async () => {
      window.history.replaceState(null, "", "/custom-agents/");
      stubEmployeeEdit();
      render(<App />);
      fireEvent.click(await screen.findByRole("link", { name: /^Finance Auditor/ }));
      fireEvent.click(await screen.findByRole("link", { name: "Tasks" }));
      await openEmployeeEditor();
      expect(currentAddress()).toBe(workUrl);
      await act(async () => { window.history.back(); });
      await screen.findByRole("heading", { name: "Finance Auditor" });
      expect(currentAddress()).toBe(workUrl);
      await act(async () => { window.history.back(); });
      await screen.findByRole("link", { name: /^Finance Auditor/ });
      expect(window.location.search).toBe("");
    });
    it("keeps the roster address during Hire and clears the cancelled hire draft", async () => {
      window.history.replaceState(null, "", "/custom-agents/");
      const write = stubEmployeeEdit();
      render(<App />);
      fireEvent.click(await screen.findByRole("button", { name: "Hire employee" }));
      fireEvent.click(await screen.findByRole("button", { name: "More options" }));
      fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Unsaved hire" } });
      expect(currentAddress()).toBe("/custom-agents/");
      fireEvent.click(screen.getByRole("button", { name: "Back to Agents" }));
      fireEvent.click(await screen.findByRole("button", { name: "Hire employee" }));
      fireEvent.click(await screen.findByRole("button", { name: "More options" }));
      expect((screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("");
      expect(write).not.toHaveBeenCalled();
    });
    it("opens the one hire question from the + in the list, also from an open employee", async () => {
      for (const address of ["/threads/", workUrl]) {
        window.history.replaceState(null, "", address);
        stubEmployeeEdit();
        const view = render(<App />);
        fireEvent.click(await screen.findByRole("button", { name: "Add an agent" }));
        expect(await screen.findByLabelText("What takes your time every week?")).toBeTruthy();
        expect(currentAddress()).toBe("/custom-agents/");
        view.unmount();
      }
    });
    it("opens an employee workspace from the directory and Back returns", async () => {
      window.history.replaceState(null, "", "/custom-agents/");
      stub();
      render(<App />);
      fireEvent.click(await screen.findByRole("link", { name: /^Finance Auditor/ }));
      const back = await screen.findByRole("button", { name: "Back to employees" });
      fireEvent.click(back);
      await screen.findByRole("link", { name: /^Finance Auditor/ });
      expect(screen.queryByRole("button", { name: "Back to employees" })).toBeNull();
    });
    it("resolves a human manager using the selected team directory", async () => {
      const workspaceId = `ws_${"c".repeat(24)}`, actor = "reader@example.test", manager = "manager@example.test";
      const membership = { workspaceId, userId: actor, role: "member", version: 1, joinedAt: 1 };
      const workspace = { workspaceId, name: "Reporting team", version: 1, createdAt: 1, membership };
      const profile = { ...employee, config: { ...employee.config, reportsTo: { kind: "user", userId: manager } } };
      window.history.replaceState(null, "", `/custom-agents/?employee=${employee.id}&workspace=${workspaceId}&section=profile`);
      localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
      const originalFetch = fetch;
      const request = vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
        const path = String(url);
        if (path === "/api/whoami") return Response.json({ agent: actor, auth: "better-auth", teamMember: true });
        if (path === "/api/workspaces") return Response.json({ workspaces: [workspace] });
        if (path === `/api/workspaces/${workspaceId}`) return Response.json({ workspace: { ...workspace, members: [{ ...membership, userId: manager, displayName: "Sam Chen" }] } });
        if (path.startsWith("/api/custom-agents")) return Response.json({ agents: [profile] });
        if (path.endsWith("/access")) return Response.json({ level: "view", grants: [] });
        return originalFetch(url, options);
      });
      vi.stubGlobal("fetch", request);
      render(<App />);
      fireEvent.click(await screen.findByRole("button", { name: /^Department/ }));
      const reporting = within(await screen.findByRole("region", { name: "Reporting" }));
      await reporting.findByText(`Sam Chen (${manager})`);
      expect(request.mock.calls.some(([url, options]) =>
        url === `/api/workspaces/${workspaceId}` && new Headers(options?.headers).get("X-Shiba-Workspace") === workspaceId)).toBe(true);
    });
    it("gives the employee a URL that survives reload and browser Back", async () => {
      window.history.replaceState(null, "", "/custom-agents/");
      stub();
      const { unmount } = render(<App />);
      const open = await screen.findByRole("link", { name: /^Finance Auditor/ });
      expect(open.getAttribute("href")).toBe(`/custom-agents/?employee=${employee.id}`);
      fireEvent.click(open);
      await screen.findByRole("region", { name: "Finance Auditor employee page" });
      expect(window.location.pathname + window.location.search).toBe(`/custom-agents/?employee=${employee.id}`);
      unmount();
      render(<App />);
      await screen.findByRole("region", { name: "Finance Auditor employee page" });
      await act(async () => {
        window.history.replaceState(null, "", "/custom-agents/");
        window.dispatchEvent(new PopStateEvent("popstate"));
      });
      await screen.findByRole("link", { name: /^Finance Auditor/ });
      expect(screen.queryByRole("region", { name: "Finance Auditor employee page" })).toBeNull();
    });
    it("keeps the section in the address, replaces the entry when it changes and restores it on reload", async () => {
      window.history.replaceState(null, "", `/custom-agents/?employee=${employee.id}&section=work`);
      stub();
      const { unmount } = render(<App />);
      const tasks = await screen.findByRole("link", { name: "Tasks" });
      expect(tasks.getAttribute("aria-current")).toBe("page");
      const before = window.history.length;
      fireEvent.click(screen.getByRole("link", { name: "Setup" }));
      fireEvent.click(await screen.findByRole("button", { name: "Who can use it" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Who can use it" }).getAttribute("aria-expanded")).toBe("true"));
      expect(window.location.search).toBe(`?employee=${employee.id}&section=access`);
      expect(window.history.length).toBe(before);
      unmount();
      render(<App />);
      expect((await screen.findByRole("button", { name: "Who can use it" })).getAttribute("aria-expanded")).toBe("true");
    });
    it("opens an archived employee read-only, with no chat or edit, and restores it for a manager", async () => {
      const archived = { ...employee, archivedAt: 5 };
      let restored = false;
      window.history.replaceState(null, "", `/custom-agents/?employee=${employee.id}`);
      localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
      const originalFetch = fetch;
      vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
        const path = String(url);
        if (path === "/api/whoami") return Response.json({ agent: "owner@example.com", auth: "access" });
        if (path === "/api/workspaces") return Response.json({ workspaces: [] });
        if (path === `/api/custom-agents/${employee.id}/restore`) { restored = true; return Response.json({ agent: employee }); }
        if (path === "/api/custom-agents?archived=true") return Response.json({ agents: restored ? [] : [archived] });
        if (path.startsWith("/api/custom-agents")) return Response.json({ agents: restored ? [employee] : [] });
        return originalFetch(url, options);
      }));
      render(<App />);
      await screen.findByRole("region", { name: "Finance Auditor employee page" });
      expect(screen.getByText(/Archived, read-only/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: /^Chat with / })).toBeNull();
      expect(screen.queryByRole("button", { name: "Edit profile" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Restore employee" }));
      await waitFor(() => expect(screen.queryByText(/Archived, read-only/)).toBeNull());
      expect(await screen.findByRole("button", { name: /^Chat with / })).toBeTruthy();
    });
    it("does not open an archived employee that belongs to a workspace the reader cannot use", async () => {
      const archivedElsewhere = { ...employee, archivedAt: 5 };
      window.history.replaceState(null, "", `/custom-agents/?employee=${employee.id}&workspace=ws_${"9".repeat(24)}`);
      localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
      const calls: string[] = [];
      const originalFetch = fetch;
      vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
        const path = String(url);
        calls.push(path);
        if (path === "/api/whoami") return Response.json({ agent: "owner@example.com", auth: "access" });
        if (path === "/api/workspaces") return Response.json({ workspaces: [] });
        if (path.startsWith("/api/custom-agents")) return Response.json({ agents: [archivedElsewhere] });
        return originalFetch(url, options);
      }));
      render(<App />);
      await screen.findByRole("region", { name: "Employee unavailable" });
      expect(screen.queryByRole("region", { name: "Finance Auditor employee page" })).toBeNull();
      expect(calls.filter((path) => path.includes("archived=true"))).toEqual([]);
    });
    it("explains an empty personal workspace on an unavailable employee link, and only when the workspace is empty", async () => {
      const unknownEmployee = { ...employee, id: `cag-${"9".repeat(24)}` };
      window.sessionStorage.clear();
      window.history.replaceState(null, "", `/custom-agents/?employee=${unknownEmployee.id}`);
      localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
      const originalFetch = fetch;
      let roster: unknown[] = [];
      vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
        const path = String(url);
        if (path === "/api/whoami") return Response.json({ agent: "owner@example.com", auth: "access" });
        if (path === "/api/workspaces") return Response.json({ workspaces: [] });
        if (path.startsWith("/api/custom-agents")) return Response.json({ agents: roster });
        return originalFetch(url, options);
      }));
      const view = render(<App />);
      await screen.findByRole("region", { name: "Employee unavailable" });
      expect(screen.getByRole("complementary", { name: "Empty personal workspace" })).toBeTruthy();
      view.unmount();
      roster = [employee];
      render(<App />);
      await screen.findByRole("region", { name: "Employee unavailable" });
      expect(screen.queryByRole("complementary", { name: "Empty personal workspace" })).toBeNull();
      expect(screen.queryByRole("region", { name: "Finance Auditor employee page" })).toBeNull();
    });

    it("shows a retryable failure, not unavailable, when the archived lookup fails", async () => {
      const archived = { ...employee, archivedAt: 5 };
      let archivedCalls = 0;
      window.history.replaceState(null, "", `/custom-agents/?employee=${employee.id}`);
      localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
      const originalFetch = fetch;
      vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
        const path = String(url);
        if (path === "/api/whoami") return Response.json({ agent: "owner@example.com", auth: "access" });
        if (path === "/api/workspaces") return Response.json({ workspaces: [] });
        if (path === "/api/custom-agents?archived=true") {
          archivedCalls += 1;
          return archivedCalls === 1 ? new Response("down", { status: 503 }) : Response.json({ agents: [archived] });
        }
        if (path.startsWith("/api/custom-agents")) return Response.json({ agents: [] });
        return originalFetch(url, options);
      }));
      render(<App />);
      await screen.findByRole("heading", { name: "Employees could not be loaded" });
      expect(screen.queryByRole("region", { name: "Employee unavailable" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      await screen.findByRole("region", { name: "Finance Auditor employee page" });
      expect(screen.getByText(/Archived, read-only/)).toBeTruthy();
      expect(archivedCalls).toBe(2);
    });
    describe("a team-only member with an archived link", () => {
      const id = `ws_${"a".repeat(24)}`, actor = "member@example.com";
      const archived = { ...employee, archivedAt: 5 };
      const stubMember = (level: string) => {
        const calls: Array<{ path: string; workspace: string | null }> = [];
        localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, id);
        localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
        const originalFetch = fetch;
        vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
          const path = String(url);
          calls.push({ path, workspace: new Headers(options?.headers).get("X-Shiba-Workspace") });
          if (path === "/api/whoami") return Response.json({ agent: actor, auth: "better-auth", teamMember: true });
          if (path === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role: "member", version: 1, joinedAt: 1 } }] });
          if (path.endsWith("/access")) return Response.json({ level, grants: [] });
          if (path === "/api/custom-agents?archived=true") return Response.json({ agents: [archived] });
          if (path.startsWith("/api/custom-agents")) return Response.json({ agents: [] });
          return originalFetch(url, options);
        }));
        return calls;
      };
      it("opens a team-scoped archived link read-only, asks with the workspace header, and shows no Restore without manage access", async () => {
        const calls = stubMember("chat");
        window.history.replaceState(null, "", `/custom-agents/?employee=${employee.id}&workspace=${id}`);
        render(<App />);
        await screen.findByRole("region", { name: "Finance Auditor employee page" });
        expect(screen.getByText(/Archived, read-only/)).toBeTruthy();
        expect(screen.queryByRole("button", { name: /^Chat with / })).toBeNull();
        expect(screen.queryByRole("button", { name: "Edit profile" })).toBeNull();
        await waitFor(() => expect(calls.some((call) => call.path.endsWith("/access"))).toBe(true));
        await act(async () => { await Promise.resolve(); });
        expect(screen.queryByRole("button", { name: "Restore employee" })).toBeNull();
        const archivedCalls = calls.filter((call) => call.path.includes("archived=true"));
        expect(archivedCalls.length).toBeGreaterThan(0);
        expect(archivedCalls.every((call) => call.workspace === id)).toBe(true);
      });
      it("offers Restore on a team-scoped archived link once the access read returns manage", async () => {
        stubMember("manage");
        window.history.replaceState(null, "", `/custom-agents/?employee=${employee.id}&workspace=${id}`);
        render(<App />);
        await screen.findByRole("region", { name: "Finance Auditor employee page" });
        const restore = await screen.findByRole("button", { name: "Restore employee" }) as HTMLButtonElement;
        expect(restore.disabled).toBe(false);
      });
      it("shows only the unavailable state for a personal archived link and never asks for archived records", async () => {
        const calls = stubMember("manage");
        window.history.replaceState(null, "", `/custom-agents/?employee=${employee.id}`);
        render(<App />);
        await screen.findByRole("region", { name: "Employee unavailable" });
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(screen.getByRole("region", { name: "Employee unavailable" })).toBeTruthy();
        expect(screen.queryByRole("region", { name: "Finance Auditor employee page" })).toBeNull();
        expect(calls.filter((call) => call.path.includes("archived=true"))).toEqual([]);
      });
    });
    describe("employee status", () => {
      const teamId = `ws_${"a".repeat(24)}`, actor = "member@example.com";
      const stubStatus = (opts: { team: boolean; sessions?: unknown[] | "fail"; tasks?: unknown[] | "fail" }) => {
        localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
        if (opts.team) localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, teamId);
        const originalFetch = fetch;
        vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
          const path = String(url);
          if (path === "/api/whoami") return Response.json(opts.team ? { agent: actor, auth: "better-auth", teamMember: true } : { agent: "owner@example.com", auth: "access" });
          if (path === "/api/workspaces") return Response.json({ workspaces: opts.team ? [{ workspaceId: teamId, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: teamId, userId: actor, role: "owner", version: 1, joinedAt: 1 } }] : [] });
          if (path === `/api/workspaces/${teamId}/work`) return opts.tasks === "fail" ? new Response("down", { status: 503 }) : Response.json({ workspaceId: teamId, currentActorId: `human:${actor}`, tasks: opts.tasks ?? [], truncated: false });
          if (path.endsWith("/access")) return Response.json({ level: "manage", grants: [] });
          if (path === "/api/sessions" && options?.method !== "POST") return opts.sessions === "fail" ? new Response("down", { status: 503 }) : Response.json({ sessions: opts.sessions ?? [] });
          if (path.startsWith("/api/custom-agents")) return Response.json({ agents: [employee] });
          return originalFetch(url, options);
        }));
      };
      const card = async () => within(await screen.findByRole("list", { name: "Saved employees" })).getByRole("link", { name: /^Finance Auditor/ });
      it("reads a personal employee's threads for the card and the page, and shows no presence claim", async () => {
        window.history.replaceState(null, "", "/custom-agents/");
        stubStatus({ team: false, sessions: [{ id: "t1", name: "Audit", agentName: "web:x:t1", updatedAt: 5, metadata: { customAgentId: employee.id, status: "running" } }] });
        render(<App />);
        await waitFor(async () => expect((await card()).textContent).toBe("Finance Auditor Working · Audit"));
        fireEvent.click(await card());
        const page = await screen.findByRole("region", { name: "Finance Auditor employee page" });
        expect(within(page).getAllByText("Working · 1").length).toBeGreaterThan(0);
        expect(within(page).queryByText(/idle|online|available for/i)).toBeNull();
      });
      it("says there is no active work, not idle, for a personal employee with no running thread", async () => {
        window.history.replaceState(null, "", "/custom-agents/");
        stubStatus({ team: false, sessions: [{ id: "t1", name: "Audit", agentName: "web:x:t1", updatedAt: 5, metadata: { customAgentId: employee.id, status: "completed" } }] });
        render(<App />);
        // The row says when it was last active and what it did. It makes no claim about now.
        await waitFor(async () => expect((await card()).textContent).toMatch(/^Finance Auditor.*ago Audit$/));
        expect((await card()).textContent).not.toMatch(/idle|ready|working/i);
      });
      it("shows the status as unavailable, never quiet, when the thread list cannot be read", async () => {
        window.history.replaceState(null, "", "/custom-agents/");
        stubStatus({ team: false, sessions: "fail" });
        render(<App />);
        fireEvent.click(await card());
        expect(await screen.findByText("Status unavailable")).toBeTruthy();
        expect(screen.queryByText(/No active work|Working/)).toBeNull();
      });
      it("reads shared tasks in a team workspace and never reads personal threads there", async () => {
        window.history.replaceState(null, "", "/custom-agents/");
        const task = (id: string, status: string) => ({ workspaceId: teamId, id, roomId: `room_${"b".repeat(24)}`, roomTitle: "Room", title: id, assigneeKind: "agent", assigneeActorId: `agent:${employee.id}`, status, updatedAt: 9 });
        stubStatus({ team: true, tasks: [task("t-a", "needs-approval"), task("t-b", "running")], sessions: [{ id: "t1", name: "Personal", agentName: "x", updatedAt: 5, metadata: { customAgentId: employee.id, status: "running" } }] });
        render(<App />);
        await waitFor(async () => expect((await card()).textContent).toMatch(/^Finance Auditor Needs you · /));
        expect((await card()).textContent).not.toContain("Working");
      });
      it("shows a failed team task read as unavailable on the page", async () => {
        window.history.replaceState(null, "", "/custom-agents/");
        stubStatus({ team: true, tasks: "fail" });
        render(<App />);
        fireEvent.click(await card());
        expect(await screen.findByText("Status unavailable")).toBeTruthy();
      });
    });
    it("shows one unavailable state for an unknown id and opens no other employee", async () => {
      window.history.replaceState(null, "", `/custom-agents/?employee=cag-${"0".repeat(24)}`);
      stub();
      render(<App />);
      await screen.findByRole("region", { name: "Employee unavailable" });
      expect(screen.queryByRole("region", { name: "Finance Auditor employee page" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Back to employees" }));
      await screen.findByRole("link", { name: /^Finance Auditor/ });
      expect(window.location.search).toBe("");
    });
    it.each([
      ["opens an employee of the open team", false, true],
      ["opens an employee of the open team", true, true],
      ["shows only the unavailable state for an employee that the open team does not list", false, false],
      ["shows only the unavailable state for an employee that the open team does not list", true, false],
    ])("%s from a link without a workspace, for a team-only member (remembered workspace: %s)", async (_label, remembered, listed) => {
      const actor = "teammate@example.com";
      const id = `ws_${"a".repeat(24)}`;
      if (remembered) localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, id);
      window.history.replaceState(null, "", `/custom-agents/?employee=${employee.id}`);
      localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
      const originalFetch = fetch;
      vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
        const path = String(url);
        if (path === "/api/whoami") return Response.json({ agent: actor, auth: "better-auth", teamMember: true });
        if (path === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role: "member", version: 1, joinedAt: 1 } }] });
        if (path.startsWith("/api/custom-agents")) return Response.json({ agents: listed ? [employee] : [] });
        return originalFetch(url, options);
      }));
      render(<App />);
      const [shown, hidden] = listed ? ["Finance Auditor employee page", "Employee unavailable"] : ["Employee unavailable", "Finance Auditor employee page"];
      await screen.findByRole("region", { name: shown });
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(screen.getByRole("region", { name: shown })).toBeTruthy();
      expect(screen.queryByRole("region", { name: hidden })).toBeNull();
      if (!listed) expect(screen.queryByRole("heading", { level: 1, name: "Agents" })).toBeNull();
      expect(localStorage.getItem(`shiba:team-workspace:${encodeURIComponent(actor)}`)).toBe(id);
    });
    it("refuses a link into a workspace the reader is not a member of, even for an id it can list", async () => {
      window.history.replaceState(null, "", `/custom-agents/?employee=${employee.id}&workspace=ws_${"9".repeat(24)}`);
      stub();
      render(<App />);
      const unavailable = await screen.findByRole("region", { name: "Employee unavailable" });
      expect(screen.queryByRole("region", { name: "Finance Auditor employee page" })).toBeNull();
      expect(within(unavailable).queryByText(/Finance Auditor/)).toBeNull();
      expect(new URLSearchParams(window.location.search).get("workspace")).toBe(`ws_${"9".repeat(24)}`);
    });
    it("opens a team employee on its chat, for a member who may chat", async () => {
      const id = `ws_${"a".repeat(24)}`, actor = "member@example.com";
      localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, id);
      window.history.replaceState(null, "", `/custom-agents/?employee=${employee.id}&workspace=${id}`);
      localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
      const originalFetch = fetch;
      vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
        const path = String(url);
        if (path === "/api/whoami") return Response.json({ agent: actor, auth: "better-auth", teamMember: true });
        if (path === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role: "member", version: 1, joinedAt: 1 } }] });
        if (path.endsWith("/access")) return Response.json({ level: "chat", grants: [] });
        if (path.startsWith("/api/custom-agents")) return Response.json({ agents: [employee] });
        return originalFetch(url, options);
      }));
      render(<App />);
      await screen.findByRole("region", { name: "Finance Auditor employee page" });
      expect(screen.getByRole("link", { name: "Chat" }).getAttribute("aria-current")).toBe("page");
      expect(await screen.findByText(/^This chat is for questions and drafts\. Only you can see it/)).toBeTruthy();
      fireEvent.click(screen.getByRole("link", { name: "Setup" }));
      expect(await screen.findByText("Review supplied records.")).toBeTruthy();
    });
    it("opens that employee's workspace from the Chief of Staff page", async () => {
      window.history.replaceState(null, "", "/chief-of-staff/");
      stub();
      render(<App />);
      const page = await screen.findByRole("region", { name: "Chief of staff" });
      fireEvent.click(await within(page).findByRole("button", { name: /Finance Auditor/ }));
      await screen.findByRole("button", { name: "Back to employees" });
    });
  });

  it("gives an invited member only controls that work: no hire, no personal workspace, no Chrome helper", async () => {
    showPhoneScreen();
    const id = `ws_${"a".repeat(24)}`, actor = "member@example.com";
    // This choice was saved before; an invited account has no personal workspace to open.
    localStorage.setItem(`shiba:personal-workspace:${encodeURIComponent(actor)}`, "1");
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/chief-of-staff/");
    const originalFetch = fetch;
    const paths: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      paths.push(path);
      if (path === "/api/whoami") return Response.json({ agent: actor, auth: "better-auth", teamMember: true });
      if (path === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role: "member", version: 1, joinedAt: 1 } }] });
      return originalFetch(url, options);
    }));
    render(<App />);
    await screen.findByRole("heading", { name: "This page is not part of a team" });
    expect(screen.getByRole("button", { name: "Open team chat" })).toBeTruthy();
    for (const name of [/personal workspace/i, "Add an agent"]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(paths.some((path) => path.startsWith("/api/chrome-browser/") || path === "/api/needs-you")).toBe(false);
    // The phone menu follows the same rule as the computer menu.
    await openPhoneMenu();
    const phoneMenu = within(await screen.findByRole("dialog", { name: "Workspace navigation" }));
    expect(phoneMenu.getByRole("button", { name: "Agents" })).toBeTruthy();
    expect(phoneMenu.queryByRole("button", { name: "Add an agent" })).toBeNull();
  });

  it("shows the Chief of Staff page in personal scope and the personal-only notice in a team workspace", async () => {
    const id = `ws_${"e".repeat(24)}`, actor = "owner@example.com";
    window.history.replaceState(null, "", "/chief-of-staff/");
    const originalFetch = fetch;
    const mock = (workspaces: unknown[]) => vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const requested = String(url);
      if (requested === "/api/whoami") return Response.json({ agent: actor, auth: "access" });
      if (requested === "/api/workspaces") return Response.json({ workspaces });
      return originalFetch(url, options);
    }));
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    mock([]);
    const personal = render(<App />);
    await screen.findByRole("region", { name: "Chief of staff" });
    expect(screen.queryByRole("heading", { name: "Open this feature in your personal workspace" })).toBeNull();
    personal.unmount();
    mock([{ workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role: "owner", version: 1, joinedAt: 1 } }]);
    localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, id);
    render(<App />);
    await screen.findByRole("heading", { name: "Open this feature in your personal workspace" });
  });

  it("opens the Computers page inside a team workspace with workspace-scoped reads and an operator-only fleet note", async () => {
    const id = `ws_${"a".repeat(24)}`, actor = "member@example.com";
    window.history.replaceState(null, "", "/remote/");
    const originalFetch = fetch;
    const reads: Array<{ path: string; workspace: string | null }> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const requested = String(url);
      const headers = new Headers((options?.headers as HeadersInit | undefined) ?? undefined);
      if (requested === "/api/whoami") return Response.json({ agent: actor, auth: "access" });
      if (requested === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role: "member", version: 1, joinedAt: 1 } }] });
      if (requested === "/api/computers") return Response.json({ error: "Deployment operator required." }, { status: 403 });
      if (requested === "/api/custom-agents" || requested === "/api/collaboration/rooms") {
        reads.push({ path: requested, workspace: headers.get("X-Shiba-Workspace") });
        return Response.json(requested === "/api/custom-agents" ? { agents: [] } : { rooms: [] });
      }
      return originalFetch(url, options);
    }));
    localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, id);
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    render(<App />);
    expect(await screen.findByText(/Paired computers are managed by deployment operators/)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Open this feature in your personal workspace" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add computer" })).toBeNull();
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.filter((read) => read.path === "/api/custom-agents" && read.workspace === id).length).toBeGreaterThan(0);
  });

  it("loads the Library inside a team workspace with the workspace selector", async () => {
    const id = `ws_${"b".repeat(24)}`, actor = "member@example.com";
    window.history.replaceState(null, "", "/memory/?tab=library");
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const requested = String(url);
      if (requested === "/api/whoami") return Response.json({ agent: actor, auth: "access" });
      if (requested === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role: "member", version: 1, joinedAt: 1 } }] });
      if (requested === "/api/library") {
        const headers = new Headers((options?.headers as HeadersInit | undefined) ?? undefined);
        if (headers.get("X-Shiba-Workspace") !== id) return Response.json({ error: "Select an active team workspace to use this feature." }, { status: 403 });
        return Response.json({ generatedAt: 1, counts: { all: 1, recent: 1, notInFolder: 0, deleted: 0, deletedAgents: 0, types: { images: 0, documents: 1, code: 0, spreadsheets: 0, "audio-video": 0, other: 0 } }, agents: [], workflows: [], items: [{ id: "knowledge-file:1", type: "documents", title: "TEAM-BRIEF.md", mime: "text/markdown", createdAt: 1, description: "Knowledge file not in a folder", source: { kind: "knowledge-file", label: "Knowledge file" } }], deletedItems: [], truncated: false, incomplete: false });
      }
      return originalFetch(url, options);
    }));
    localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, id);
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    render(<App />);
    expect(await screen.findByText("TEAM-BRIEF.md")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Open this feature in your personal workspace" })).toBeNull();
  });

  it.each(["notice", "link", "menu"])("lets a team member reach the Company brain from the team memory %s, with no personal views", async (entry) => {
    const id = `ws_${"9".repeat(24)}`, actor = "member@example.com";
    window.history.replaceState(null, "", entry === "link" ? "/knowledge/brain/" : entry === "menu" ? "/team/" : "/memory/");
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const requested = String(url);
      if (requested === "/api/whoami") return Response.json({ agent: actor, auth: "access" });
      if (requested === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role: "member", version: 1, joinedAt: 1 } }] });
      if (requested.startsWith("/api/brain/")) {
        const headers = new Headers((options?.headers as HeadersInit | undefined) ?? undefined);
        if (headers.get("X-Shiba-Workspace") !== id) return Response.json({ error: "Select an active team workspace to use this feature." }, { status: 403 });
        if (requested === "/api/brain/settings") return Response.json({ enabled: true, canEdit: false });
        return Response.json(requested.startsWith("/api/brain/open") ? { pending: [], unresolved: [], conflicts: [] } : { entities: [] });
      }
      if (requested.startsWith("/api/memory/")) return Response.json({ facts: [{ id: "f1" }], sessions: [], sources: [] });
      return originalFetch(url, options);
    }));
    localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, id);
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    render(<App />);
    if (entry === "notice") {
      await screen.findByRole("heading", { name: "Open this feature in your personal workspace" });
      fireEvent.click(screen.getByRole("button", { name: "Open Company brain" }));
    }
    if (entry === "menu") {
      fireEvent.click(await screen.findByRole("button", { name: "More" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Company brain" }));
    }
    expect(await screen.findByRole("form", { name: "Add a fact" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Open this feature in your personal workspace" })).toBeNull();
    // Only the shared view is offered, so a member cannot step into a personal memory view from here.
    expect(screen.getAllByText("Company brain").length).toBeGreaterThan(0);
    expect(screen.queryByText("Banked Facts")).toBeNull();
    expect(screen.queryByText("Recorded Sessions")).toBeNull();
    // Search and reload read personal memory, so neither is offered here.
    expect(screen.queryByRole("button", { name: "Reload memory" })).toBeNull();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    const calls = vi.mocked(fetch).mock.calls.map(([url, options]) => ({ url: String(url), workspace: new Headers((options?.headers as HeadersInit | undefined) ?? undefined).get("X-Shiba-Workspace") }));
    expect(calls.filter((call) => call.url.startsWith("/api/memory/"))).toEqual([]);
    const brainCalls = calls.filter((call) => call.url.startsWith("/api/brain/"));
    expect(brainCalls.length).toBeGreaterThan(0);
    expect(brainCalls.every((call) => call.workspace === id)).toBe(true);
  });

  it.each(["/inbox/", "/memory/", "/knowledge/wiki/"])("never fetches or shows personal %s data in a team workspace", async (path) => {
    const id = `ws_${"f".repeat(24)}`, actor = "owner@example.com";
    window.history.replaceState(null, "", path);
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const requested = String(url);
      if (requested === "/api/whoami") return Response.json({ agent: actor, auth: "access" });
      if (requested === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role: "owner", version: 1, joinedAt: 1 } }] });
      if (requested.startsWith("/api/emails")) return Response.json({ emails: [{ id: "e1", status: "unread", direction: "inbound", subject: "PERSONAL-SUBJECT" }] });
      if (requested.startsWith("/api/drafts")) return Response.json({ drafts: [] });
      if (requested === "/api/mailboxes") return Response.json({ mailboxes: [{ address: "me@personal.example", label: "PERSONAL-MAILBOX" }] });
      if (requested === "/api/memory/projects") return Response.json({ projects: [{ id: "p1", name: "PERSONAL-PROJECT" }] });
      if (requested.startsWith("/api/memory/")) return Response.json({ facts: [{ id: "f1" }], sessions: [], sources: [] });
      return originalFetch(url, options);
    }));
    localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, id);
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    render(<App />);
    await screen.findByRole("heading", { name: "Open this feature in your personal workspace" });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    const personalCalls = vi.mocked(fetch).mock.calls.map(([url]) => String(url)).filter((url) => /^\/api\/(emails|drafts|mailboxes|memory)/.test(url));
    expect(personalCalls).toEqual([]);
    expect(screen.queryByRole("complementary", { name: path === "/inbox/" ? "Mailbox" : "Memory" })).toBeNull();
    expect(screen.queryByText(/PERSONAL-/)).toBeNull();
  });

  it.each(["/inbox/", "/memory/"])("fetches %s data a bounded number of times in personal mode", async (path) => {
    const actor = "owner@example.com";
    window.history.replaceState(null, "", path);
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const requested = String(url);
      if (requested === "/api/whoami") return Response.json({ agent: actor, auth: "access" });
      if (requested === "/api/workspaces") return Response.json({ workspaces: [] });
      if (requested.startsWith("/api/emails")) return Response.json({ emails: [] });
      if (requested.startsWith("/api/drafts")) return Response.json({ drafts: [] });
      if (requested === "/api/mailboxes") return Response.json({ mailboxes: [{ address: "me@example.com", label: "Me" }] });
      if (requested === "/api/memory/projects") return Response.json({ projects: [] });
      if (requested.startsWith("/api/memory/")) return Response.json({ facts: [], sessions: [], sources: [] });
      return originalFetch(url, options);
    }));
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    render(<App />);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
    const calls = vi.mocked(fetch).mock.calls.map(([url]) => String(url));
    // A render/refetch loop produces thousands of calls; a healthy page makes a handful.
    for (const prefix of ["/api/mailboxes", "/api/emails", "/api/drafts", "/api/memory/facts", "/api/memory/sessions", "/api/memory/sources"]) {
      expect(calls.filter((url) => url.startsWith(prefix)).length, prefix).toBeLessThanOrEqual(4);
    }
  });

  it("opens the memory Sources view without a render loop", async () => {
    window.history.replaceState(null, "", "/memory/");
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const requested = String(url);
      if (requested === "/api/whoami") return Response.json({ agent: "owner@example.com", auth: "access" });
      if (requested === "/api/workspaces") return Response.json({ workspaces: [] });
      if (requested === "/api/memory/projects") return Response.json({ projects: [] });
      if (requested.startsWith("/api/memory/")) return Response.json({ facts: [], sessions: [], sources: [] });
      if (requested.startsWith("/api/emails")) return Response.json({ emails: [] });
      if (requested.startsWith("/api/drafts")) return Response.json({ drafts: [] });
      if (requested === "/api/mailboxes") return Response.json({ mailboxes: [] });
      return originalFetch(url, options);
    }));
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /Sources/ }));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
    const calls = vi.mocked(fetch).mock.calls.map(([url]) => String(url));
    expect(calls.filter((url) => url.startsWith("/api/memory/sources")).length).toBeGreaterThan(0);
    expect(calls.filter((url) => url.startsWith("/api/memory/sources")).length).toBeLessThanOrEqual(4);
  });

  it("starts an agent thread from the Agents panel through the shared creation guard", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/custom-agents/");
    const originalFetch = fetch;
    const template = EMPLOYEE_TEMPLATES.find((item) => item.id === "research")!;
    const profile = { id: "research-agent", slug: template.slug, version: 1, config: { ...template.config, harness: "opencode" } };
    let finish!: (response: Response) => void;
    const createSession = vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; }));
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/custom-agents") return Response.json({ agents: [profile] });
      if (String(url) === "/api/sessions" && options?.method === "POST") return createSession();
      return originalFetch(url, options);
    }));
    render(<App />);
    const start = await screen.findByRole("button", { name: `New chat with ${profile.config.name}` }) as HTMLButtonElement;
    // Starting a thread opens once the thread registry has answered.
    await waitFor(() => expect(start.disabled).toBe(false));
    fireEvent.click(start);
    fireEvent.click(start);
    fireEvent.click(start);
    expect(createSession).toHaveBeenCalledOnce();
    await act(async () => finish(Response.json({}, { status: 503 })));
    fireEvent.click(start);
    expect(createSession).toHaveBeenCalledTimes(2);
    await act(async () => finish(Response.json({ session: { id: "agent-thread", name: profile.config.name, agentName: "research-chat", updatedAt: 1, metadata: { customAgentId: profile.id } } })));
  });

  it("does not read a personal employee directory for an invitee with no workspace", async () => {
    window.history.replaceState(null, "", "/custom-agents/");
    const originalFetch = fetch;
    const fetcher = vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/whoami") return Response.json({ agent: "invitee@example.com", auth: "better-auth", teamMember: true });
      if (String(url) === "/api/custom-agents") return new Response(null, { status: 403 });
      return originalFetch(url, options);
    });
    vi.stubGlobal("fetch", fetcher);
    render(<App />);
    await screen.findByRole("heading", { name: "Your team workspace" });
    expect(fetcher.mock.calls.some(([url]) => String(url) === "/api/custom-agents")).toBe(false);
    expect(screen.queryByText(/Employees couldn’t load/)).toBeNull();
  });

  it("joins the workspace an invited account signed up for, and opens its Home", async () => {
    window.history.replaceState(null, "", "/app/?email_verified=1");
    const actor = "invitee@example.com", id = `ws_${"a".repeat(24)}`;
    const workspace = { workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role: "member", version: 1, joinedAt: 1 } };
    let joined = false;
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/whoami") return Response.json({ agent: actor, auth: "better-auth", teamMember: true });
      if (path === "/api/workspaces") return Response.json({ workspaces: joined ? [workspace] : [] });
      if (path === "/api/workspaces/invitations/enrolled") { joined = true; return Response.json({ workspace }); }
      return originalFetch(url, options);
    }));
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: /^Good / });
    expect(localStorage.getItem(`shiba:team-workspace:${encodeURIComponent(actor)}`)).toBe(id);
    // The address follows in an effect after the heading is on screen.
    await waitFor(() => expect(window.location.pathname).toBe("/home/"));
  });

  it("keeps a team on Employees when the link names that view", async () => {
    window.history.replaceState(null, "", "/app/?view=custom-agents");
    const actor = "teammate@example.com", id = `ws_${"a".repeat(24)}`;
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/whoami") return Response.json({ agent: actor, auth: "better-auth", teamMember: true });
      if (path === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role: "member", version: 1, joinedAt: 1 } }] });
      return originalFetch(url, options);
    }));
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "Agents" });
  });

  it.each(["owner", "admin", "member"] as const)("shows the %s of a team its employees, without the personal session and links twice", async (role) => {
    window.history.replaceState(null, "", "/custom-agents/");
    const actor = "teammate@example.com";
    const id = `ws_${"a".repeat(24)}`;
    localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, id);
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/whoami") return Response.json({ agent: actor, auth: "better-auth", teamMember: true });
      if (path === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role, version: 1, joinedAt: 1 } }] });
      return originalFetch(url, options);
    }));
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "Agents" });
    // A team's employees answer when somebody asks them, so a primary employee changes nothing here.
    expect(screen.queryByRole("region", { name: "Primary employee" })).toBeNull();
    expect(screen.queryByText("Default session")).toBeNull();
    expect(screen.getByRole("button", { name: "All agents" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getAllByRole("button", { name: "Jobs" })).toHaveLength(1);
  });

  it.each([[true, "Nova"], [false, "Agents"]])("opens the employee that a teammate used last, when the list fits beside it (%s)", async (wide, title) => {
    window.history.replaceState(null, "", "/work/");
    const actor = "teammate@example.com";
    const id = `ws_${"a".repeat(24)}`;
    const people = ["Atlas", "Nova"].map((name, index) => ({ id: `cag-${String(index + 1).repeat(24)}`, slug: name.toLowerCase(), version: 1, config: { name, instructions: "Help.", harness: "opencode" } }));
    localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, id);
    rememberLastEmployee(actor, id, people[1]!.id);
    const media = window.matchMedia.bind(window);
    const width = vi.spyOn(window, "matchMedia").mockImplementation((query) => query === "(min-width: 64rem)" ? { matches: wide } as MediaQueryList : media(query));
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/whoami") return Response.json({ agent: actor, auth: "better-auth", teamMember: true });
      if (path === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role: "admin", version: 1, joinedAt: 1 } }] });
      if (path === "/api/custom-agents") return Response.json({ agents: people });
      return originalFetch(url, options);
    }));
    render(<App />);
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url) === "/api/custom-agents")).toBe(true));
    await act(async () => {});
    fireEvent.click(await screen.findByRole("button", { name: "Agents" }));
    expect(await screen.findByRole("heading", { level: 1, name: title })).toBeTruthy();
    width.mockRestore();
  });

  it("removes invitation secrets from the address before sign-in without submitting them", async () => {
    const token = "a".repeat(64);
    window.history.replaceState(null, "", `/app/?view=team&invite=1#invite=${token}`);
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/whoami") return Response.json({ code: "better_auth" }, { status: 401 });
      if (String(url) === "/api/auth/invitation-policy") return Response.json({ enabled: true });
      if (String(url) === "/api/auth/bootstrap") return Response.json({ locked: true });
      return originalFetch(url, options);
    }));
    render(<App />);
    await screen.findByRole("heading", { name: "Join your team" });
    expect(window.location.hash).toBe("");
    // The form asks for a token only when the link brought none.
    expect(screen.queryByLabelText(/^Invitation link/)).toBeNull();
    for (const [url, options] of vi.mocked(fetch).mock.calls) {
      expect(String(url)).not.toContain(token);
      expect(options?.method ?? "GET").toBe("GET");
    }
    expect(JSON.stringify(localStorage)).not.toContain(token);
  });

  it("does not let a late onboarding read interrupt navigation to Team settings", async () => {
    let finish!: (response: Response) => void;
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/whoami") return Response.json({ agent: "test-operator", auth: "better-auth" });
      if (String(url) === "/api/onboarding/progress") return new Promise<Response>(resolve => { finish = resolve; });
      return originalFetch(url, options);
    }));
    render(<App />);
    await waitFor(() => expect(finish).toBeTypeOf("function"));
    await act(async () => { window.history.pushState(null, "", "/team/"); window.dispatchEvent(new PopStateEvent("popstate")); });
    await act(async () => finish(Response.json({ revision: 1, currentStep: "channels", dismissedAt: null, activatedAt: null, draftTask: null,
      connectionVerifiedAt: null, firstSuccessfulRunAt: null, acceptedArtifactAt: null, evidence: { connectedProvider: false, successfulRun: false, acceptedDeliverable: false } })));
    expect(window.location.pathname).toBe("/custom-agents/");
    expect(screen.queryByRole("textbox", { name: "Task draft" })).toBeNull();
  });

  it("retains invitation context across an uncommitted suspended render", async () => {
    const token = "b".repeat(64);
    window.history.replaceState(null, "", `/app/?view=team&invite=1#invite=${token}`);
    let resume!: () => void;
    mocks.suspension = new Promise<void>(resolve => { resume = resolve; });
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/whoami") return Response.json({ code: "better_auth" }, { status: 401 });
      if (String(url) === "/api/auth/invitation-policy") return Response.json({ enabled: false, reason: "Email transport is unavailable." });
      if (String(url) === "/api/auth/bootstrap") return Response.json({ locked: true });
      return originalFetch(url, options);
    }));
    render(<Suspense fallback={<p>Loading dashboard</p>}><App /></Suspense>);
    expect(window.location.hash).toContain(token);
    await act(async () => { mocks.suspension = null; resume(); });
    await screen.findByRole("heading", { name: "Join your team" });
    expect(screen.queryByLabelText(/^Invitation link/)).toBeNull();
    expect(window.location.hash).toBe("");
    expect(screen.getByText("Email transport is unavailable.")).toBeTruthy();
  });

  it("preserves an invited member's explicit shared-chat view after sign-in", async () => {
    const id = `ws_${"c".repeat(24)}`, actor = "member@example.com";
    localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, id);
    window.history.replaceState(null, "", "/collaboration/");
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/whoami") return Response.json({ agent: actor, auth: "better-auth", teamMember: true });
      if (String(url) === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Shared team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role: "member", version: 1, joinedAt: 1 } }] });
      if (String(url) === "/api/collaboration/rooms") return Response.json({ rooms: [{ roomId: "room-1", title: "Shared room", visibility: "private" }] });
      if (String(url) === `/api/collaboration/rooms/room-1`) return Response.json({
        room: { roomId: "room-1", title: "Shared room", visibility: "private" }, currentUserId: actor,
        members: [], messages: [], handoffs: [],
      });
      return originalFetch(url, options);
    }));
    render(<App />);
    await screen.findByText(/Chat with your team/);
    await screen.findByRole("heading", { name: "Shared room" });
    expect(window.location.pathname).toBe("/threads/");
    expect(window.location.search).toBe("?tab=collaboration");
    expect(screen.queryByRole("textbox", { name: "Task draft" })).toBeNull();
    expect(screen.getByRole("button", { name: "Assign a task" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Request employee work" })).toBeNull();
  });

  it("unmounts cached private mail and never revives a private socket in a team workspace", async () => {
    const id = `ws_${"d".repeat(24)}`, actor = "owner@example.com";
    localStorage.setItem(`shiba:personal-workspace:${encodeURIComponent(actor)}`, "1");
    window.history.replaceState(null, "", "/inbox/");
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/whoami") return Response.json({ agent: actor, auth: "access" });
      if (String(url) === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Private-safe team", version: 1, createdAt: 1, membership: { workspaceId: id, userId: actor, role: "owner", version: 1, joinedAt: 1 } }] });
      return originalFetch(url, options);
    }));
    render(<App />);
    await screen.findByTestId("private-mailbox");
    fireEvent.click(screen.getByRole("button", { name: /(· workspace|^Workspace profile)$/ }));
    // The workspace list loads in the background; the open menu lists it once it arrives.
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Private-safe team" }));
    await waitFor(() => expect(screen.queryByTestId("private-mailbox")).toBeNull());
    await act(async () => { window.dispatchEvent(new Event("online")); document.dispatchEvent(new Event("visibilitychange")); });
    expect(mocks.agent.reconnect).not.toHaveBeenCalled();
    expect(screen.queryByText("PRIVATE-MAILBOX-CONTENT")).toBeNull();
  });

  it("reloads before a different verified account can inherit private widget caches", async () => {
    let actor = "a@example.com";
    window.history.replaceState(null, "", "/inbox/");
    const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/whoami") return Response.json({ agent: actor, auth: "access" });
      return originalFetch(url, options);
    }));
    try {
      render(<App />);
      await screen.findByTestId("private-mailbox");
      actor = "b@example.com";
      await act(async () => { window.dispatchEvent(new Event("online")); });
      await waitFor(() => expect(reload).toHaveBeenCalledOnce());
      expect(screen.queryByTestId("private-mailbox")).toBeNull();
      expect(screen.queryByText("PRIVATE-MAILBOX-CONTENT")).toBeNull();
    } finally { reload.mockRestore(); }
  });

  it("preserves the legacy local personal surface without requesting email-only team APIs", async () => {
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/whoami") return Response.json({ agent: "default", auth: "none" });
      return originalFetch(url, options);
    }));
    render(<App />);
    await screen.findByRole("group", { name: "Work views" });
    expect(screen.queryByRole("region", { name: "Workspace verification" })).toBeNull();
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url) === "/api/workspaces")).toBe(false);
  });
});

describe("personal provider task selection", () => {
  it("prefills the connected default while preserving an explicit task choice", async () => {
    window.history.replaceState(null, "", "/threads/");
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    const priorFetch = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/providers") return Response.json({ defaultProviderId: "codex", providers: [{
        id: "codex", harness: "codex-subscription", defaultModel: "openai/example", connection: { phase: "connected" },
      }] });
      return priorFetch(url, options);
    }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Turn into task" }));
    await waitFor(() => expect(screen.getByTestId("selected-harness").textContent).toBe("codex-subscription"));
    fireEvent.click(screen.getByRole("button", { name: "Choose Claude API" }));
    await openSettingsFromAccountMenu();
    fireEvent.click(await screen.findByRole("button", { name: "Back to app" }));
    await waitFor(() => expect(screen.getByTestId("selected-harness").textContent).toBe("claude-code"));
  });
});

describe("first-run setup reminders", () => {
  function installProgress(overrides: Partial<FirstRunProgressSnapshot> = {}) {
    let progress: FirstRunProgressSnapshot = {
      revision: 1, currentStep: "channels", dismissedAt: 1, activatedAt: null,
      connectionVerifiedAt: null, firstSuccessfulRunAt: null, acceptedArtifactAt: null,
      draftTaskId: null, draftTask: null,
      evidence: { connectedProvider: false, successfulRun: false, acceptedDeliverable: false },
      ...overrides,
    };
    const originalFetch = fetch;
    const updates = vi.fn();
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/whoami") return Response.json({ agent: "test-operator", auth: "better-auth" });
      if (String(url) === "/api/onboarding/progress") {
        if (options?.method === "POST") {
          const body = JSON.parse(String(options.body));
          updates(body);
          progress = { ...progress, revision: progress.revision + 1,
            ...(body.action === "resume" ? { dismissedAt: null } : {}),
            ...(body.draftTask ? { draftTask: { ...EMPTY_ONBOARDING_DRAFT, ...progress.draftTask, ...body.draftTask } } : {}),
          };
        }
        return Response.json({ ...progress, status: deriveOnboardingStatus(progress) });
      }
      return originalFetch(url, options);
    }));
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    return updates;
  }

  /** The rail checklist is the one place that lists unfinished setup steps. */
  async function openChecklistStep(label: string) {
    fireEvent.click(await screen.findByRole("button", { name: /^Get started, \d+ of \d+ done$/ }));
    const steps = await screen.findByRole("list", { name: "Required setup steps" });
    fireEvent.click(within(steps).getByRole("button", { name: label }));
  }

  it("counts the required first-run steps only in the rail checklist", async () => {
    writeChecklist("test-operator", { enabled: true, dismissed: false, tooltipSeen: true, done: ["first-task", "provider", "employee", "invite"] });
    installProgress({
      draftTaskId: "draft_00000000-0000-4000-8000-000000000001",
      draftTask: { ...EMPTY_ONBOARDING_DRAFT, goal: "Launch plan", audience: "Operations", acceptance: "Risks listed", preparedAt: 2 },
      evidence: { connectedProvider: true, successfulRun: false, acceptedDeliverable: false },
    });
    render(<App />);
    expect(await screen.findByRole("button", { name: "Get started, 5 of 7 done" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Setup reminder" })).toBeNull();
    expect(screen.queryByText(/steps? left/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /test-operator · workspace/ }));
    expect(await screen.findByRole("menuitem", { name: "Get started" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: /^Setup/ })).toBeNull();
  });

  it.each(["/threads/", "/work/"])("shows no setup bar or popup on %s after setup is skipped", async (path) => {
    window.history.replaceState(null, "", path);
    const updates = installProgress();
    render(<App />);
    expect(await screen.findByRole("button", { name: "Get started, 0 of 7 done" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Setup reminder" })).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Your first task is waiting" })).toBeNull();
    expect(screen.queryByText(/steps? left/)).toBeNull();
    expect(updates).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe(path);
  });

  it("never shows reminders for an activated account", async () => {
    installProgress({ activatedAt: 9 });
    render(<App />);
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/onboarding/progress", expect.anything()));
    await act(async () => {});
    expect(screen.queryByRole("region", { name: "Setup reminder" })).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Your first task is waiting" })).toBeNull();
  });

  it("hides reminders while the first-run flow auto-opens on its first step", async () => {
    window.history.replaceState(null, "", "/threads/");
    installProgress({ dismissedAt: null });
    render(<App />);
    const setup = await screen.findByRole("region", { name: "What should your first AI employee help with?" });
    expect(setup.textContent).toContain("Step 1 of 4");
    expect(within(setup).getByRole("button", { name: "Skip setup" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Setup reminder" })).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Your first task is waiting" })).toBeNull();
  });

  it("opens the first-run flow from the employees landing for a new account", async () => {
    window.history.replaceState(null, "", "/custom-agents/");
    installProgress({ dismissedAt: null });
    render(<App />);
    const setup = await screen.findByRole("region", { name: "What should your first AI employee help with?" });
    expect(setup.textContent).toContain("Step 1 of 4");
  });

  it("does not prompt a person to return to setup from Employees after they skipped it", async () => {
    window.history.replaceState(null, "", "/custom-agents/");
    installProgress({ draftTask: { ...EMPTY_ONBOARDING_DRAFT, goal: "Saved before skipping" } });
    render(<App />);
    await screen.findByRole("button", { name: "Get started, 1 of 7 done" });
    expect(screen.queryByRole("region", { name: "Return to first task setup" })).toBeNull();
  });

  it("re-reads provider readiness when the window returns and leaves the model step once a model is ready", async () => {
    window.history.replaceState(null, "", "/threads/");
    installProgress({ dismissedAt: null, draftTask: { ...EMPTY_ONBOARDING_DRAFT, currentStep: "goal", employeeId: "employee_1", employeeVersion: 3, completedSteps: ["employee"] } });
    const originalFetch = fetch;
    let connected = false;
    let providerReads = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/custom-agents") {
        return Response.json({ agents: [{ id: "employee_1", orgId: "self-hosted", slug: "scout", version: 3, config: { name: "Scout", instructions: "Research carefully.", harness: "opencode" } }] });
      }
      if (String(url) === "/api/providers") {
        providerReads += 1;
        return Response.json({
          org: "self-hosted",
          defaultProviderId: null,
          providers: [{
            id: "codex", label: "Codex plan", blurb: "Codex via sign-in.", adapter: "codex-acp", packageName: "codex-acp",
            license: "Apache-2.0", harness: "codex-acp", protocol: "acp", spawn: ["codex"], defaultModel: "openai/example",
            docsUrl: "https://example.com", credentialEnv: [], isDefault: false,
            capabilities: { streamsText: true, toolCalls: true, permissions: true, setModel: true, oauth: true, apiKey: true, acp: true },
            connection: { phase: connected ? "connected" : "disconnected", authMode: "oauth", testedAt: null, testOk: null },
          }],
        });
      }
      return originalFetch(url, options);
    }));
    render(<App />);
    const step = await screen.findByRole("region", { name: "Scout needs a model to think with" });
    expect(step.textContent).toContain("Step 2 of 4");
    await waitFor(() => expect(providerReads).toBeGreaterThan(0));
    const readsBefore = providerReads;
    connected = true;
    act(() => { window.dispatchEvent(new Event("focus")); });
    await waitFor(() => expect(providerReads).toBeGreaterThan(readsBefore));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Scout needs a model to think with" })).toBeNull());
  });

  it("keeps a returning account with completed work out of setup once the runs read lands", async () => {
    window.history.replaceState(null, "", "/threads/");
    installProgress({ dismissedAt: null });
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url).startsWith("/api/runs")) {
        return Response.json({
          runs: [{ runId: "old-run", task: "Ship the old brief", status: "completed", repoUrl: "", sandboxId: "s", baseBranch: "main", publishPullRequest: false, generation: 1, createdAt: 1, updatedAt: 2 }],
        });
      }
      return originalFetch(url, options);
    }));
    render(<App />);
    await waitFor(() => expect(screen.queryByRole("region", { name: "What should your first AI employee help with?" })).toBeNull());
  });

  it("opens the first-run flow from a checklist step without writing progress", async () => {
    const updates = installProgress({ draftTask: null });
    render(<App />);
    await openChecklistStep("Describe your goal");
    await screen.findByRole("region", { name: "What should your first AI employee help with?" });
    expect(updates).not.toHaveBeenCalled();
  });

  it("does not count an unprepared first-task draft as checklist completion", async () => {
    writeChecklist("test-operator", { enabled: true, dismissed: false, tooltipSeen: true, done: [] });
    installProgress({
      draftTaskId: "draft_00000000-0000-4000-8000-000000000001",
      draftTask: { ...EMPTY_ONBOARDING_DRAFT, goal: "Only one setup answer" },
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Get started, 1 of 7 done" }));
    const checklist = screen.getByRole("dialog", { name: "Get started checklist" });
    expect(within(checklist).getByRole("button", { name: "Describe your goal (complete)" })).toBeTruthy();
    expect(within(checklist).getByRole("button", { name: "Review your first task" })).toBeTruthy();
  });

  it("closes the mobile navigation sheet when a checklist item opens setup", async () => {
    showPhoneScreen();
    writeChecklist("test-operator", { enabled: true, dismissed: false, tooltipSeen: true, done: [] });
    installProgress();
    render(<App />);
    await openPhoneMenu();
    const sheet = await screen.findByRole("dialog", { name: "Workspace navigation" });
    fireEvent.click(await within(sheet).findByRole("button", { name: "Get started, 0 of 7 done" }));
    fireEvent.click(within(sheet).getByRole("button", { name: "Describe your goal" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Workspace navigation" })).toBeNull());
    await screen.findByRole("region", { name: "What should your first AI employee help with?" });
  });

  it("counts the desktop checklist step as done inside the desktop shell", async () => {
    writeChecklist("test-operator", { enabled: true, dismissed: false, tooltipSeen: true, done: [] });
    window.shibaDesktop = { capabilities: [], status: async () => null, onStatus: () => () => {} } as never;
    installProgress();
    render(<App />);
    const control = await screen.findByRole("button", { name: "Get started, 0 of 7 done" });
    fireEvent.click(control);
    const dialog = await screen.findByRole("dialog", { name: "Get started checklist" });
    const desktopItem = within(dialog).getByRole("button", { name: /Connect a computer/ });
    expect(desktopItem.textContent).toContain("Connect a computer");
    expect(desktopItem.querySelector(".line-through")).not.toBeNull();
    delete window.shibaDesktop;
  });

  it("saves an employee the account already has and moves on to the next step", async () => {
    window.history.replaceState(null, "", "/threads/");
    const updates = installProgress({ dismissedAt: null, draftTask: { ...EMPTY_ONBOARDING_DRAFT, currentStep: "heard" } });
    const progressFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/custom-agents") {
        return Response.json({ agents: [{ id: "employee_1", orgId: "self-hosted", slug: "scout", version: 3, config: { name: "Scout", instructions: "Research carefully.", harness: "opencode" } }] });
      }
      return progressFetch(url, options);
    }));
    render(<App />);
    const setup = await screen.findByRole("region", { name: "What should your first AI employee help with?" });
    fireEvent.click(await within(setup).findByRole("radio", { name: "Scout" }));
    fireEvent.click(within(setup).getByRole("button", { name: "Continue with Scout" }));
    await waitFor(() => expect(updates).toHaveBeenCalledWith(expect.objectContaining({
      action: "save-draft",
      draftTask: expect.objectContaining({ employeeId: "employee_1", employeeVersion: 3, currentStep: "goal", completedSteps: ["employee"] }),
    })));
  });

  describe("with an employee whose first task is not sent yet", () => {
    const SCOUT_CHAT = "11111111-1111-4111-8111-111111111111", OTHER_CHAT = "22222222-2222-4222-8222-222222222222";
    const openAt = (address: string, draft: Partial<OnboardingDraft> = {}) => {
      window.history.replaceState(null, "", address);
      installProgress({ dismissedAt: null, draftTask: { ...EMPTY_ONBOARDING_DRAFT, currentStep: "goal", employeeId: "employee_1", employeeVersion: 3, completedSteps: ["employee"], skippedSteps: ["connections"], ...draft } });
      const progressFetch = fetch;
      const chat = (id: string, name: string, updatedAt: number, metadata = {}) => ({ id, name, agentName: `web:test-operator:${id}`, createdAt: 1, updatedAt, metadata });
      vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
        const path = String(url);
        if (path === "/api/custom-agents") return Response.json({ agents: [{ id: "employee_1", orgId: "self-hosted", slug: "scout", version: 3, config: { name: "Scout", instructions: "Research carefully.", harness: "opencode" } }] });
        const sessions = [chat(OTHER_CHAT, "Budget questions", 9), chat(SCOUT_CHAT, "Scout", 5, { customAgentId: "employee_1" })];
        if (path === "/api/sessions") return Response.json({ sessions, defaultSessionId: "default" });
        const resumed = /^\/api\/sessions\/([^/]+)\/resume$/.exec(path)?.[1];
        if (resumed) return Response.json({ session: sessions.find((session) => session.id === resumed), resumed: true });
        return progressFetch(url, options);
      }));
      render(<App />);
    };
    const openChat = () => new URLSearchParams(window.location.search).get("session");
    const settled = async () => {
      await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/onboarding/progress", expect.anything()));
      await screen.findByRole("button", { name: "Rename thread" });
      for (let turn = 0; turn < 5; turn += 1) await act(async () => {});
    };

    it("ends the setup in the employee's chat from the bare address", async () => {
      openAt("/");
      await waitFor(() => expect(openChat()).toBe(SCOUT_CHAT));
    });

    it("keeps the chat that the address names", async () => {
      openAt(`/threads/?session=${OTHER_CHAT}`);
      await settled();
      expect(openChat()).toBe(OTHER_CHAT);
      expect(fetch).not.toHaveBeenCalledWith(`/api/sessions/${SCOUT_CHAT}/resume`, expect.anything());
    });

    it("still ends in the employee's chat when the person finishes the setup screen at another address", async () => {
      openAt(`/threads/?session=${OTHER_CHAT}`, { currentStep: "employee", employeeId: null, employeeVersion: null, completedSteps: [] });
      const setup = await screen.findByRole("region", { name: "What should your first AI employee help with?" });
      fireEvent.click(await within(setup).findByRole("radio", { name: "Scout" }));
      fireEvent.click(within(setup).getByRole("button", { name: "Continue with Scout" }));
      await waitFor(() => expect(openChat()).toBe(SCOUT_CHAT));
    });
  });

  it("resumes a prepared first task at Providers without writing progress", async () => {
    const updates = installProgress({ draftTaskId: "draft_fixture", draftTask: {
      ...EMPTY_ONBOARDING_DRAFT, goal: "A brief", audience: "My team", acceptance: "Reviewed", preparedAt: 1,
    } });
    render(<App />);
    await openChecklistStep("Connect a provider");
    await waitFor(() => expect(window.location.pathname).toBe("/settings/"));
    expect(updates).not.toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: "First task setup" })).toBeNull();
  });

  it("does not show a personal reminder in a selected team workspace", async () => {
    const id = `ws_${"a".repeat(24)}`;
    const actor = "owner@example.com";
    localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, id);
    installProgress();
    const progressFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/whoami") return Response.json({ agent: actor, auth: "better-auth" });
      if (String(url) === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1,
        membership: { workspaceId: id, userId: actor, role: "owner", version: 1, joinedAt: 1 } }] });
      return progressFetch(url, options);
    }));
    render(<App />);
    await screen.findByRole("button", { name: /(· workspace|^Workspace profile)$/ });
    await act(async () => {});
    expect(screen.queryByRole("region", { name: "Setup reminder" })).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Your first task is waiting" })).toBeNull();
  });
});

describe("bot page without a thread", () => {
  const research = { id: `cag-${"a".repeat(24)}`, orgId: "self-hosted", slug: "research", version: 1, config: { name: "Research bot", instructions: "Write briefs.", harness: "opencode" } };
  const engineering = { id: `cag-${"e".repeat(24)}`, orgId: "self-hosted", slug: "engineering", version: 1, config: { name: "Engineering bot", instructions: "Review code.", harness: "opencode" } };
  const RESEARCH_THREAD = "11111111-1111-4111-8111-111111111111";
  const ENGINEERING_THREAD = "22222222-2222-4222-8222-222222222222";
  const researchThread = { id: RESEARCH_THREAD, name: "Competitor brief", agentName: `web:test-operator:${RESEARCH_THREAD}`, createdAt: 3, updatedAt: 3, metadata: { customAgentId: research.id } };
  const engineeringThreadRecord = { id: ENGINEERING_THREAD, name: "Flaky test triage", agentName: `web:test-operator:${ENGINEERING_THREAD}`, createdAt: 2, updatedAt: 2, metadata: { customAgentId: engineering.id } };

  /** Two bots; Research always has a thread, Engineering only when asked. */
  function stubBots(resume?: (path: string) => Promise<Response>, engineeringThread?: boolean) {
    const originalFetch = fetch;
    const request = vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/whoami") return Response.json({ agent: "test-operator", auth: "access" });
      if (path === "/api/custom-agents" && options?.method !== "POST") return Response.json({ agents: [research, engineering] });
      if (path === "/api/sessions" && options?.method === "POST") return Response.json({ status: 201, session: { id: "55555555-5555-4555-8555-555555555555", name: "Engineering bot", agentName: "web:test-operator:55555555-5555-4555-8555-555555555555", createdAt: 5, updatedAt: 5, metadata: { customAgentId: engineering.id } } });
      if (path === "/api/sessions" && options?.method !== "POST") return Response.json({ sessions: engineeringThread ? [researchThread, engineeringThreadRecord] : [researchThread], defaultSessionId: "default" });
      if (/^\/api\/sessions\/[^/]+\/resume$/.test(path)) return resume ? resume(path) : Response.json({ session: researchThread, resumed: true });
      if (path === "/api/agents") return Response.json({ agents: [] });
      if (path === "/api/approvals") return Response.json({ approvals: [], decided: [] });
      if (path.startsWith("/api/runs")) return Response.json({ runs: [] });
      return originalFetch(url, options);
    });
    vi.stubGlobal("fetch", request);
    return request;
  }

  /** A bot's page is reachable from the Agents view, where every bot is listed. */
  async function openBotFromAgentsView(name: RegExp) {
    await act(async () => {
      window.history.pushState(null, "", "/custom-agents/");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    fireEvent.click(await screen.findByRole("link", { name }));
    fireEvent.click(await screen.findByRole("button", { name: /^Chat with / }));
  }

  it("opens a threadless bot without borrowing the previous bot's thread", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", `/threads/?session=${RESEARCH_THREAD}`);
    mocks.chat.messages = [];
    const request = stubBots();
    render(<App />);
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(RESEARCH_THREAD));

    await openBotFromAgentsView(/Engineering bot/);

    await screen.findByRole("heading", { name: "What should Engineering bot work on?" });
    expect(screen.queryByTestId("task-composer")).toBeNull();
    expect(screen.queryByLabelText(/Thread name|Rename thread/i)).toBeNull();
    await waitFor(() => expect(new URLSearchParams(window.location.search).has("session")).toBe(false));

    fireEvent.click(screen.getByRole("button", { name: "Start a chat with Engineering bot" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith("/api/sessions", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ name: "Engineering bot", metadata: { customAgentId: engineering.id } }),
    })));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe("55555555-5555-4555-8555-555555555555"));
    expect(screen.queryByRole("heading", { name: "What should Engineering bot work on?" })).toBeNull();
  });

  it("keeps thread rename available when prior work exists", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", `/threads/?session=${RESEARCH_THREAD}`);
    mocks.chat.messages = [];
    const bots = stubBots();
    const run = { runId: "prior-run", task: "Compile the weekly brief", status: "completed", repoUrl: "", sandboxId: "s", baseBranch: "main", publishPullRequest: false, generation: 1, createdAt: 1, updatedAt: 2 };
    vi.stubGlobal("fetch", vi.fn((url: string | URL | Request, options?: RequestInit) =>
      String(url).startsWith("/api/runs") ? Promise.resolve(Response.json({ runs: [run] })) : bots(url, options)));
    render(<App />);

    await screen.findByRole("button", { name: /Compile the weekly brief/ });
    expect(screen.getByRole("button", { name: "Rename thread" })).toBeTruthy();
  });

  it("resumes an employee's newest thread from the Threads panel without creating one", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    const OLDER_RESEARCH_THREAD = "33333333-3333-4333-8333-333333333333";
    const olderResearchThread = { ...researchThread, id: OLDER_RESEARCH_THREAD, name: "Older brief", agentName: `web:test-operator:${OLDER_RESEARCH_THREAD}`, createdAt: 1, updatedAt: 1 };
    window.history.replaceState(null, "", "/threads/");
    mocks.chat.messages = [];
    const bots = stubBots(undefined, true);
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) =>
      String(url) === "/api/sessions" && options?.method !== "POST"
        ? Response.json({ sessions: [olderResearchThread, researchThread, engineeringThreadRecord], defaultSessionId: "default" })
        : bots(url, options)));
    const urlSession = () => new URLSearchParams(window.location.search).get("session");
    const created = () => bots.mock.calls.filter(([url, options]) => String(url) === "/api/sessions" && (options as RequestInit | undefined)?.method === "POST");
    render(<App />);

    // A ready personal registry lists employees in place of the flat chat list; their threads stay collapsed.
    const employees = async () => within(await screen.findByRole("list", { name: "Agents" }));
    expect((await employees()).queryByText("Older brief")).toBeNull();
    fireEvent.click(await (await employees()).findByRole("button", { name: "Show Research bot threads" }));
    expect((await employees()).getByRole("group", { name: "Research bot threads" })).toBeTruthy();
    expect((await employees()).getByText("Competitor brief")).toBeTruthy();
    expect((await employees()).getByText("Older brief")).toBeTruthy();

    // Choosing an employee resumes its newest thread, not an older one.
    fireEvent.click(await (await employees()).findByRole("button", { name: employeeRowName("Research bot") }));
    await waitFor(() => expect(urlSession()).toBe(RESEARCH_THREAD));
    expect(bots).toHaveBeenCalledWith(`/api/sessions/${RESEARCH_THREAD}/resume`, expect.objectContaining({ method: "POST" }));
    expect(bots).not.toHaveBeenCalledWith(`/api/sessions/${OLDER_RESEARCH_THREAD}/resume`, expect.anything());

    fireEvent.click((await employees()).getByRole("button", { name: employeeRowName("Engineering bot") }));
    await waitFor(() => expect(urlSession()).toBe(ENGINEERING_THREAD));
    expect(bots).toHaveBeenCalledWith(`/api/sessions/${ENGINEERING_THREAD}/resume`, expect.objectContaining({ method: "POST" }));
    expect(created()).toHaveLength(0);

    // An older thread is still reachable directly from the same list.
    fireEvent.click((await employees()).getByText("Older brief"));
    await waitFor(() => expect(urlSession()).toBe(OLDER_RESEARCH_THREAD));
    expect(created()).toHaveLength(0);

    // New chat stays in this panel, and the search is at the top of the page.
    expect(screen.getByRole("button", { name: "New chat" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByRole("dialog", { name: "Search" })).toBeTruthy();
  });

  it("opens an employee with no thread on its own empty page instead of creating a thread", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", `/threads/?session=${RESEARCH_THREAD}`);
    mocks.chat.messages = [];
    const request = stubBots();
    render(<App />);
    // The panel can re-mount while the registry settles, so look it up fresh each time.
    const engineeringRow = await waitFor(() => within(screen.getByRole("list", { name: "Agents" })).getByRole("button", { name: employeeRowName("Engineering bot") }));
    fireEvent.click(engineeringRow);
    await screen.findByRole("heading", { name: "What should Engineering bot work on?" });
    expect(request.mock.calls.filter(([url, options]) => String(url) === "/api/sessions" && (options as RequestInit | undefined)?.method === "POST")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Start a chat with Engineering bot" })).toBeTruthy();
  });

  it("opens the general composer only after New chat succeeds from a threadless employee", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", `/threads/?session=${RESEARCH_THREAD}`);
    mocks.chat.messages = [];
    const bots = stubBots();
    const newThreadId = "66666666-6666-4666-8666-666666666666";
    const createGeneralThread = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json({
        session: { id: newThreadId, name: "New chat", agentName: `web:test-operator:${newThreadId}`, updatedAt: 5 },
      }, { status: 201 }));
    vi.stubGlobal("fetch", vi.fn((url: string | URL | Request, options?: RequestInit) =>
      String(url) === "/api/sessions" && options?.method === "POST"
        ? createGeneralThread(options.body)
        : bots(url, options)));
    render(<App />);

    const emptyPage = { name: "What should Engineering bot work on?" };
    const employees = await screen.findByRole("list", { name: "Agents" });
    fireEvent.click(within(employees).getByRole("button", { name: employeeRowName("Engineering bot") }));
    await screen.findByRole("heading", emptyPage);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "New chat" })); });

    expect(createGeneralThread).toHaveBeenCalledExactlyOnceWith("{}");
    expect(screen.getByRole("heading", emptyPage)).toBeTruthy();
    expect(screen.queryByTestId("chat-composer")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    await screen.findByTestId("chat-composer");
    expect(screen.queryByRole("heading", emptyPage)).toBeNull();
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(newThreadId));
    expect(createGeneralThread.mock.calls).toEqual([["{}"], ["{}"]]);
  });

  it("opens Analytics without resuming a thread when selecting a recent run", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/");
    mocks.chat.messages = [];
    const bots = stubBots();
    const run = { runId: "recent-run", task: "Compile the weekly brief", status: "completed", repoUrl: "", sandboxId: "s", baseBranch: "main", publishPullRequest: false, generation: 1, createdAt: 1, updatedAt: 2 };
    vi.stubGlobal("fetch", vi.fn((url: string | URL | Request, options?: RequestInit) =>
      String(url).startsWith("/api/runs") ? Promise.resolve(Response.json({ runs: [run] })) : bots(url, options)));
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: /^Compile the weekly brief/ }));
    await screen.findByRole("heading", { name: "Usage" });
    await waitFor(() => expect(window.location.pathname).toBe("/settings/"));
    expect(bots.mock.calls.some(([url]) => String(url).endsWith("/resume"))).toBe(false);
  });

  it("opens Analytics at its own address after a same-view history traversal", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/");
    mocks.chat.messages = [];
    const bots = stubBots();
    const run = { runId: "recent-run", task: "Compile the weekly brief", status: "completed", repoUrl: "", sandboxId: "s", baseBranch: "main", publishPullRequest: false, generation: 1, createdAt: 1, updatedAt: 2 };
    vi.stubGlobal("fetch", vi.fn((url: string | URL | Request, options?: RequestInit) =>
      String(url).startsWith("/api/runs") ? Promise.resolve(Response.json({ runs: [run] })) : bots(url, options)));
    render(<App />);
    await screen.findByRole("button", { name: /^Compile the weekly brief/ });

    // A Back/Forward step inside one view never re-runs the URL-sync effect, so it
    // must not arm the traversal flag the next navigation depends on.
    await act(async () => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });

    fireEvent.click(screen.getByRole("button", { name: /^Compile the weekly brief/ }));
    await screen.findByRole("heading", { name: "Usage" });
    await waitFor(() => expect(window.location.pathname).toBe("/settings/"));
  });

  it("shows the conversation's unarchived run in both progress and Work details, not a newer archived run", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", `/threads/?session=${RESEARCH_THREAD}`);
    mocks.chat.messages = [];
    const bots = stubBots();
    const run = { runId: "retained-review-run", task: "Compile the weekly brief", status: "completed", repoUrl: "", sandboxId: "s", baseBranch: "main", publishPullRequest: false, generation: 1, createdAt: 1, updatedAt: 2 };
    const archived = { ...run, runId: "archived-review-run", task: "Archived brief", updatedAt: 8, archivedAt: 8 };
    vi.stubGlobal("fetch", vi.fn((url: string | URL | Request, options?: RequestInit) => {
      const path = new URL(String(url), window.location.origin);
      if (path.pathname !== "/api/runs") return bots(url, options);
      return Promise.resolve(Response.json({ runs: path.searchParams.get("session") === RESEARCH_THREAD ? [run, archived] : [] }));
    }));
    render(<App />);

    const progress = await screen.findByTestId("run-progress");
    expect(within(progress).getByText(run.task)).toBeTruthy();
    expect(within(progress).queryByText(archived.task)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Task details" }));
    await waitFor(() => {
      expect(window.location.pathname).toBe("/work/");
      const params = new URLSearchParams(window.location.search);
      expect(params.get("task")).toBe(run.runId);
      expect(params.get("taskKind")).toBe("run");
    });
  });

  it("omits Task details for shared work in default chat but still lists that work on Work", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/");
    mocks.chat.messages = [];
    const bots = stubBots();
    const run = {
      runId: "shared-automation", task: "Shared automation result", status: "completed", repoUrl: "", sandboxId: "s",
      baseBranch: "main", publishPullRequest: false, generation: 1, createdAt: 1, updatedAt: 2, fromSharedStore: true,
    };
    vi.stubGlobal("fetch", vi.fn((url: string | URL | Request, options?: RequestInit) =>
      String(url).startsWith("/api/runs") ? Promise.resolve(Response.json({ runs: [run] })) : bots(url, options)));
    render(<App />);

    expect(within(await screen.findByTestId("run-progress")).getByText(run.task)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Task details" })).toBeNull();

    pressArea(3);
    const list = await screen.findByRole("region", { name: "List view" });
    expect(await within(list).findByText(run.task)).toBeTruthy();
  });

  it("keeps an employee's thread reachable from the list when the directory fails", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/tasks/");
    mocks.chat.messages = [];
    const bots = stubBots();
    vi.stubGlobal("fetch", vi.fn((url: string | URL | Request, options?: RequestInit) =>
      String(url) === "/api/custom-agents" ? Promise.resolve(new Response(null, { status: 503 })) : bots(url, options)));
    render(<App />);

    pressArea(1);
    await openSidebarThread(/Competitor brief/, "Unavailable agent");
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(RESEARCH_THREAD));
    expect(bots).toHaveBeenCalledWith(`/api/sessions/${RESEARCH_THREAD}/resume`, expect.objectContaining({ method: "POST" }));
  });

  it("does not leave the previous bot's composer live when a bot's thread fails to resume", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", `/threads/?session=${RESEARCH_THREAD}`);
    mocks.chat.messages = [];
    stubBots(async () => new Response(JSON.stringify({ error: "Session service unavailable" }), { status: 503, headers: { "Content-Type": "application/json" } }), true);
    render(<App />);
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(RESEARCH_THREAD));

    await openBotFromAgentsView(/Engineering bot/);

    await screen.findByRole("heading", { name: /Engineering bot's thread could not be opened/ });
    // The bot and its session commit together: no Research composer survives under this employee.
    expect(screen.queryByTestId("task-composer")).toBeNull();
    expect(screen.queryByTestId("chat-composer")).toBeNull();
    await waitFor(() => expect(new URLSearchParams(window.location.search).has("session")).toBe(false));
    // The keyboard send shortcut reaches nothing here either.
    mocks.chat.sendMessage.mockClear();
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
    expect(mocks.chat.sendMessage).not.toHaveBeenCalled();
  });

  it.each(["roster", "Chat sidebar"])("opens bot details from the %s without leaving the previous composer live", async (source) => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", `/threads/?session=${RESEARCH_THREAD}`);
    mocks.chat.messages = [];
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    stubBots(async (path) => {
      if (!path.includes(ENGINEERING_THREAD)) return Response.json({ resumed: true });
      await held;
      return Response.json({ session: engineeringThreadRecord, resumed: true });
    }, true);
    render(<App />);
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(RESEARCH_THREAD));

    const closeDetails = screen.queryByRole("button", { name: "Close employee details" });
    if (closeDetails) fireEvent.click(closeDetails);
    expect(screen.queryByRole("complementary", { name: "Employee details" })).toBeNull();
    expect(screen.getByTestId("chat-composer")).toBeTruthy();

    if (source === "roster") await openBotFromAgentsView(/Engineering bot/);
    else {
      const employees = await screen.findByRole("list", { name: "Agents" });
      fireEvent.click(within(employees).getByRole("button", { name: employeeRowName("Engineering bot") }));
    }
    const details = screen.getByRole("complementary", { name: "Employee details" });
    expect(within(details).getByRole("heading", { name: "Engineering bot" })).toBeTruthy();
    await screen.findByRole("heading", { name: /Opening Engineering bot/ });
    if (source === "Chat sidebar") {
      expect(new URLSearchParams(window.location.search).get("session")).toBe(RESEARCH_THREAD);
    }
    expect(screen.queryByTestId("task-composer")).toBeNull();
    expect(screen.queryByTestId("chat-composer")).toBeNull();
    mocks.chat.sendMessage.mockClear();
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
    expect(mocks.chat.sendMessage).not.toHaveBeenCalled();

    await act(async () => { release?.(); await held; });
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(ENGINEERING_THREAD));
    expect(await screen.findByRole("button", { name: "Hide details panel" })).toBeTruthy();
    if (source === "Chat sidebar") {
      await act(async () => { window.history.back(); });
      await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(RESEARCH_THREAD));
    }
  });

  it("keeps Engineering as the recovery bot when its named thread was removed", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    // Start inside Research's named thread, with its conversation actually on
    // screen, then open Engineering, whose thread is gone.
    window.history.replaceState(null, "", `/threads/?session=${RESEARCH_THREAD}`);
    mocks.chat.messages = [{ id: "m1", role: "assistant", parts: [{ type: "text", text: "Annual report history" }] }] as never[];
    const request = stubBots(async (path) => {
      if (!path.includes(ENGINEERING_THREAD)) return Response.json({ resumed: true });
      return new Response(JSON.stringify({ error: "Session not found." }), { status: 404, headers: { "Content-Type": "application/json" } });
    }, true);
    render(<App />);
    // Wait for Research's own conversation and composer, not just the URL.
    await screen.findByText("Annual report history");
    await waitFor(() => expect(screen.getAllByRole("navigation", { name: "Breadcrumb" }).map((nav) => nav.textContent).join(" ")).toContain("Research bot"));
    expect(await screen.findByTestId("chat-composer")).toBeTruthy();
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(RESEARCH_THREAD));

    await openBotFromAgentsView(/Engineering bot/);

    await screen.findByRole("heading", { name: /Engineering bot's thread could not be opened/ });
    expect(screen.getByText(/That thread was removed from this workspace/)).toBeTruthy();
    expect(screen.queryByTestId("chat-composer")).toBeNull();
    await waitFor(() => expect(new URLSearchParams(window.location.search).has("session")).toBe(false));

    fireEvent.click(screen.getByRole("button", { name: "Start a chat with Engineering bot" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith("/api/sessions", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ name: "Engineering bot", metadata: { customAgentId: engineering.id } }),
    })));
  });

  it("does not call a superseded resume a failure", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", `/threads/?session=${RESEARCH_THREAD}`);
    mocks.chat.messages = [];
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    // Engineering's resume hangs, then fails after Research is selected again.
    stubBots(async (path) => {
      if (!path.includes(ENGINEERING_THREAD)) return Response.json({ resumed: true });
      await held;
      return new Response(JSON.stringify({ error: "late failure" }), { status: 503, headers: { "Content-Type": "application/json" } });
    }, true);
    render(<App />);
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(RESEARCH_THREAD));

    await openBotFromAgentsView(/Engineering bot/);
    await screen.findByRole("heading", { name: /Opening Engineering bot/ });

    await openSidebarThread(/Competitor brief/, "Research bot");
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(RESEARCH_THREAD));
    await act(async () => { release?.(); await held; });
    await act(async () => { await Promise.resolve(); });

    // The newer Research selection owns the page; the stale failure is not narrated.
    expect(screen.queryByRole("heading", { name: /could not be opened/ })).toBeNull();
    expect(await screen.findByTestId("chat-composer")).toBeTruthy();
  });

  it("drops a resume reply that lands after a newer bot was opened", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/");
    mocks.chat.messages = [];
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    stubBots(async () => { await held; return Response.json({ session: researchThread, resumed: true }); });
    render(<App />);
    await openSidebarThread(/Competitor brief/, "Research bot");
    await openBotFromAgentsView(/Engineering bot/);
    await screen.findByRole("heading", { name: "What should Engineering bot work on?" });

    await act(async () => { release?.(); await held; });
    await act(async () => { await Promise.resolve(); });

    expect(screen.getByRole("heading", { name: "What should Engineering bot work on?" })).toBeTruthy();
    await waitFor(() => expect(new URLSearchParams(window.location.search).has("session")).toBe(false));
    expect(screen.queryAllByRole("navigation", { name: "Breadcrumb" }).map((nav) => nav.textContent).join(" ")).not.toContain("Research bot");
  });
});

describe("bot run outputs across a thread switch", () => {
  const research = { id: `cag-${"a".repeat(24)}`, orgId: "self-hosted", slug: "research", version: 1, config: { name: "Research bot", instructions: "Write briefs.", harness: "opencode" } };
  const THREAD_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const THREAD_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const threadA = { id: THREAD_A, name: "First brief", agentName: `web:test-operator:${THREAD_A}`, createdAt: 9, updatedAt: 9, metadata: { customAgentId: research.id } };
  const threadB = { id: THREAD_B, name: "Second brief", agentName: `web:test-operator:${THREAD_B}`, createdAt: 5, updatedAt: 5, metadata: { customAgentId: research.id } };
  const finishedRun = {
    runId: "run-a", sandboxId: "sandbox-1", repoUrl: "", task: "Write the brief", baseBranch: "main",
    publishPullRequest: false, generation: 1, status: "completed", createdAt: 1, updatedAt: 2,
    customAgentId: research.id, deliverables: [{ path: "reports/first.md", bytes: 10, mediaType: "text/markdown" }],
  };

  it("ignores a 405 resume that lands after the first thread was selected again", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", `/threads/?session=${THREAD_A}`);
    mocks.chat.messages = [];
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const originalFetch = fetch;
    const runsRequests: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const parsed = new URL(String(url), "http://localhost");
      if (parsed.pathname === "/api/whoami") return Response.json({ agent: "test-operator", auth: "access" });
      if (parsed.pathname === "/api/custom-agents" && options?.method !== "POST") return Response.json({ agents: [research] });
      if (parsed.pathname === "/api/sessions" && options?.method !== "POST") return Response.json({ sessions: [threadA, threadB], defaultSessionId: "default" });
      if (/^\/api\/sessions\/[^/]+\/resume$/.test(parsed.pathname)) {
        // The second thread's resume is held, then answers 405 (route unsupported);
        // the first thread's succeeds at once.
        if (!parsed.pathname.includes(THREAD_B)) return Response.json({ resumed: true });
        await held;
        return new Response(null, { status: 405 });
      }
      if (parsed.pathname === "/api/agents") return Response.json({ agents: [] });
      if (parsed.pathname === "/api/approvals") return Response.json({ approvals: [], decided: [] });
      if (parsed.pathname.startsWith("/api/runs")) {
        runsRequests.push(parsed.pathname + parsed.search);
        return Response.json({ runs: [] });
      }
      return originalFetch(url, options);
    }));
    render(<App />);
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(THREAD_A));

    // Switch to the second thread (its resume hangs), then back to the first.
    fireEvent.click(await screen.findByRole("button", { name: /Second brief/ }));
    fireEvent.click(await screen.findByRole("button", { name: /First brief/ }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(THREAD_A));
    expect(await screen.findByTestId("chat-composer")).toBeTruthy();

    const before = runsRequests.length;
    await act(async () => { release?.(); await held; });
    await act(async () => { await Promise.resolve(); });

    // The abandoned resume's 405 must not switch session scoping off behind the
    // thread now on screen: that would send the next read to the default store.
    const after = runsRequests.slice(before);
    expect(after.filter((path) => !path.includes("session="))).toHaveLength(0);
    expect(screen.queryByText(/does not support session-scoped runs/)).toBeNull();
    expect(new URLSearchParams(window.location.search).get("session")).toBe(THREAD_A);
  });

  it("does not clear the next thread's draft while environment sealing is pending", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    writeConversationMode(THREAD_A, "work");
    writeConversationMode(THREAD_B, "work");
    window.history.replaceState(null, "", `/threads/?session=${THREAD_A}`);
    mocks.chat.messages = [];
    const plainA = { ...threadA, metadata: undefined };
    const plainB = { ...threadB, metadata: undefined };
    let releaseSeal!: () => void;
    const sealing = new Promise<void>((resolve) => { releaseSeal = resolve; });
    const queued: unknown[] = [];
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const parsed = new URL(String(url), "http://localhost");
      if (parsed.pathname === "/api/whoami") return Response.json({ agent: "test-operator", auth: "access" });
      if (parsed.pathname === "/api/custom-agents" && options?.method !== "POST") return Response.json({ agents: [] });
      if (parsed.pathname === "/api/sessions" && options?.method !== "POST") return Response.json({ sessions: [plainA, plainB], defaultSessionId: "default" });
      if (/^\/api\/sessions\/[^/]+\/resume$/.test(parsed.pathname)) return Response.json({ resumed: true });
      if (parsed.pathname === "/api/runs/env-seal" && options?.method === "POST") {
        await sealing;
        return Response.json({ sealed: "sealed-fixture", names: ["FIXTURE_KEY"], digest: "digest-fixture" });
      }
      if (parsed.pathname === "/api/runs" && options?.method === "POST") {
        queued.push(JSON.parse(String(options.body)));
        return Response.json({ approvalId: "first-task" });
      }
      if (parsed.pathname === "/api/approvals") return Response.json({ approvals: [], decided: [] });
      if (parsed.pathname.startsWith("/api/runs")) return Response.json({ runs: [] });
      return originalFetch(url, options);
    }));
    render(<App />);
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(THREAD_A));
    const composer = await screen.findByTestId("task-composer");
    fireEvent.change(within(composer).getByRole("textbox", { name: "Task draft" }), { target: { value: "Write the first brief" } });
    fireEvent.click(within(composer).getByRole("button", { name: "Add environment variable" }));
    fireEvent.click(within(composer).getByRole("button", { name: "Queue fixture task" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(expect.stringContaining("/api/runs/env-seal"), expect.objectContaining({ method: "POST" })));
    expect(readDraft(composerDraftScope("test-operator", THREAD_A))).toBe("");
    expect(readSubmittedDraft(composerDraftScope("test-operator", THREAD_A))?.text).toBe("Write the first brief");

    fireEvent.click(await screen.findByRole("button", { name: /Second brief/ }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(THREAD_B));
    const nextComposer = await screen.findByTestId("task-composer");
    const nextDraft = () => within(nextComposer).getByRole<HTMLTextAreaElement>("textbox", { name: "Task draft" });
    fireEvent.change(nextDraft(), { target: { value: "Keep the second brief draft" } });

    fireEvent.click(screen.getByRole("button", { name: /First brief/ }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(THREAD_A));
    const firstDraftAgain = within(await screen.findByTestId("task-composer")).getByRole<HTMLTextAreaElement>("textbox", { name: "Task draft" });
    expect(firstDraftAgain.value).toBe("");
    fireEvent.change(firstDraftAgain, { target: { value: "Write the first brief" } });
    fireEvent.click(screen.getByRole("button", { name: /Second brief/ }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(THREAD_B));
    expect(nextDraft().value).toBe("Keep the second brief draft");

    await act(async () => { releaseSeal(); await sealing; });
    await waitFor(() => expect(queued).toHaveLength(1));
    expect(nextDraft().value).toBe("Keep the second brief draft");
    expect(readDraft(composerDraftScope("test-operator", THREAD_A))).toBe("Write the first brief");
    expect(readSubmittedDraft(composerDraftScope("test-operator", THREAD_A))).toBeNull();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)); });
    expect(readDraft(composerDraftScope("test-operator", THREAD_B))).toBe("Keep the second brief draft");
    fireEvent.click(screen.getByRole("button", { name: /First brief/ }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(THREAD_A));
    expect((within(await screen.findByTestId("task-composer")).getByRole("textbox", { name: "Task draft" }) as HTMLTextAreaElement).value).toBe("Write the first brief");
  }, 10_000);

  it("restores an interrupted submit outbox as that thread's draft", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    writeConversationMode(THREAD_A, "work");
    window.history.replaceState(null, "", `/threads/?session=${THREAD_A}`);
    const scope = composerDraftScope("test-operator", THREAD_A);
    writeSubmittedDraft(scope, "Recovered interrupted brief", null);
    const plainA = { ...threadA, metadata: undefined };
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const parsed = new URL(String(url), "http://localhost");
      if (parsed.pathname === "/api/whoami") return Response.json({ agent: "test-operator", auth: "access" });
      if (parsed.pathname === "/api/custom-agents" && options?.method !== "POST") return Response.json({ agents: [] });
      if (parsed.pathname === "/api/sessions" && options?.method !== "POST") return Response.json({ sessions: [plainA], defaultSessionId: "default" });
      if (/^\/api\/sessions\/[^/]+\/resume$/.test(parsed.pathname)) return Response.json({ resumed: true });
      if (parsed.pathname === "/api/approvals") return Response.json({ approvals: [], decided: [] });
      if (parsed.pathname.startsWith("/api/runs")) return Response.json({ runs: [] });
      return originalFetch(url, options);
    }));

    render(<App />);

    const composer = await screen.findByTestId("task-composer");
    await waitFor(() => expect((within(composer).getByRole("textbox", { name: "Task draft" }) as HTMLTextAreaElement).value).toBe("Recovered interrupted brief"));
    expect(readSubmittedDraft(scope)).toBeNull();
    expect(readDraft(scope)).toBe("Recovered interrupted brief");
  });

  it("discards a recovered chat outbox already present in the transcript", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    writeConversationMode(THREAD_A, "chat");
    window.history.replaceState(null, "", `/threads/?session=${THREAD_A}`);
    const scope = composerDraftScope("test-operator", THREAD_A);
    writeSubmittedDraft(scope, "Already delivered chat", null, undefined, "delivered-user-message");
    const previousMessages = mocks.chat.messages;
    mocks.chat.messages = [{ id: "delivered-user-message", role: "user", parts: [{ type: "text", text: "Already delivered chat" }] }] as never;
    const plainA = { ...threadA, metadata: undefined };
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const parsed = new URL(String(url), "http://localhost");
      if (parsed.pathname === "/api/whoami") return Response.json({ agent: "test-operator", auth: "access" });
      if (parsed.pathname === "/api/custom-agents" && options?.method !== "POST") return Response.json({ agents: [] });
      if (parsed.pathname === "/api/sessions" && options?.method !== "POST") return Response.json({ sessions: [plainA], defaultSessionId: "default" });
      if (/^\/api\/sessions\/[^/]+\/resume$/.test(parsed.pathname)) return Response.json({ resumed: true });
      if (parsed.pathname === "/api/approvals") return Response.json({ approvals: [], decided: [] });
      if (parsed.pathname.startsWith("/api/runs")) return Response.json({ runs: [] });
      return originalFetch(url, options);
    }));
    try {
      render(<App />);
      await screen.findByTestId("chat-composer");
      await waitFor(() => expect(readSubmittedDraft(scope)).toBeNull());
      expect(readDraft(scope)).toBe("");
      expect((screen.getByRole("textbox", { name: "Task draft" }) as HTMLTextAreaElement).value).toBe("");
    } finally {
      mocks.chat.messages = previousMessages;
    }
  });

  it("keeps an interrupted submit outbox when recovery cannot write the normal draft store", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    writeConversationMode(THREAD_A, "work");
    window.history.replaceState(null, "", `/threads/?session=${THREAD_A}`);
    const scope = composerDraftScope("test-operator", THREAD_A);
    writeSubmittedDraft(scope, "Recovered interrupted brief", null);
    const plainA = { ...threadA, metadata: undefined };
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const parsed = new URL(String(url), "http://localhost");
      if (parsed.pathname === "/api/whoami") return Response.json({ agent: "test-operator", auth: "access" });
      if (parsed.pathname === "/api/custom-agents" && options?.method !== "POST") return Response.json({ agents: [] });
      if (parsed.pathname === "/api/sessions" && options?.method !== "POST") return Response.json({ sessions: [plainA], defaultSessionId: "default" });
      if (/^\/api\/sessions\/[^/]+\/resume$/.test(parsed.pathname)) return Response.json({ resumed: true });
      if (parsed.pathname === "/api/approvals") return Response.json({ approvals: [], decided: [] });
      if (parsed.pathname.startsWith("/api/runs")) return Response.json({ runs: [] });
      return originalFetch(url, options);
    }));
    const originalSetItem = localStorage.setItem.bind(localStorage);
    const storage = vi.spyOn(localStorage, "setItem").mockImplementation((key, value) => {
      if (key === "shiba-composer-drafts-v1:actor:test-operator") throw new Error("Storage full");
      originalSetItem(key, value);
    });
    try {
      render(<App />);
      await screen.findByTestId("task-composer");
      await waitFor(() => expect(storage).toHaveBeenCalledWith("shiba-composer-drafts-v1:actor:test-operator", expect.any(String)));
      expect(readDraft(scope)).toBe("");
      expect(readSubmittedDraft(scope)?.text).toBe("Recovered interrupted brief");
    } finally {
      storage.mockRestore();
    }
  });

  it("keeps the previous thread's file on its own session while the next read is pending", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", `/threads/?session=${THREAD_A}`);
    mocks.chat.messages = [];
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const raw = String(url);
      const parsed = new URL(raw, "http://localhost");
      if (parsed.pathname === "/api/whoami") return Response.json({ agent: "test-operator", auth: "access" });
      if (parsed.pathname === "/api/custom-agents" && options?.method !== "POST") return Response.json({ agents: [research] });
      if (parsed.pathname === "/api/sessions" && options?.method !== "POST") return Response.json({ sessions: [threadA, threadB], defaultSessionId: "default" });
      if (/^\/api\/sessions\/[^/]+\/resume$/.test(parsed.pathname)) return Response.json({ resumed: true });
      if (parsed.pathname === "/api/agents") return Response.json({ agents: [] });
      if (parsed.pathname === "/api/approvals") return Response.json({ approvals: [], decided: [] });
      if (parsed.pathname.startsWith("/api/runs")) {
        // Hold the second thread's answer so the switch is observed mid-flight.
        if (parsed.searchParams.get("session") === THREAD_B) { await held; return Response.json({ runs: [] }); }
        return Response.json({ runs: [finishedRun] });
      }
      return originalFetch(url, options);
    }));
    render(<App />);
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(THREAD_A));

    await act(async () => {
      window.history.pushState(null, "", "/custom-agents/");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    fireEvent.click(await screen.findByRole("link", { name: /^Research bot/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^Chat with / }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(THREAD_A));

    fireEvent.click(await screen.findByRole("tab", { name: "Library" }));
    const panel = within(await screen.findByRole("tabpanel", { name: "Library" }));
    const link = await panel.findByRole("link", { name: "Download reports/first.md" });
    expect(link.getAttribute("href")).toBe(`/api/runs/run-a/deliverables/0?session=${THREAD_A}`);

    fireEvent.click(await screen.findByRole("button", { name: /Second brief/ }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(THREAD_B));

    // The held answer means the old file is still in memory; it must not be
    // relabelled with the session that has not answered yet.
    await panel.findByText(/Loading this employee's captured files/);
    // Nothing anywhere on the page — panel or the conversation's own Deliverables
    // card — offers the retained file under the session that has not answered.
    expect(screen.queryAllByRole("link").map((anchor) => anchor.getAttribute("href") ?? "").join(" ")).not.toContain(THREAD_B);
    expect(screen.queryByRole("link", { name: "Download reports/first.md" })).toBeNull();

    await act(async () => { release?.(); await held; });
  });

  it("reads a live tool run's review only under the thread whose socket reported it", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", `/threads/?session=${THREAD_A}`);
    mocks.chat.messages = [];
    // Only the first thread's socket reports this run, but the hook keeps reported runs
    // after the socket changes, as agents/react does.
    const liveRun = { runId: "agent-tool:live-a", toolCallId: "call-a", status: "completed", inputPreview: { task: "Write the brief" } };
    const lateRun = { ...liveRun, runId: "agent-tool:late-a", inputPreview: { task: "Finish the first brief" } };
    const nextRun = { ...liveRun, runId: "agent-tool:live-b", inputPreview: { task: "Write the second brief" } };
    mocks.onToolEvents = () => {
      if (mocks.agentName === threadA.agentName && !mocks.tools.runsById[liveRun.runId]) {
        mocks.tools.runsById = { ...mocks.tools.runsById, [liveRun.runId]: liveRun };
      }
    };
    mocks.tools.resetLocalState.mockImplementation(() => { mocks.tools.runsById = {}; });
    const prReads: URL[] = [];
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const parsed = new URL(String(url), "http://localhost");
      if (parsed.pathname === "/api/whoami") return Response.json({ agent: "test-operator", auth: "access" });
      if (parsed.pathname === "/api/custom-agents" && options?.method !== "POST") return Response.json({ agents: [research] });
      if (parsed.pathname === "/api/sessions" && options?.method !== "POST") return Response.json({ sessions: [threadA, threadB], defaultSessionId: "default" });
      if (/^\/api\/sessions\/[^/]+\/resume$/.test(parsed.pathname)) return Response.json({ resumed: true });
      if (/\/pr\/(?:review|status)$/.test(parsed.pathname)) { prReads.push(parsed); return Response.json({ round: null }); }
      if (parsed.pathname.startsWith("/api/runs")) return Response.json({ runs: [] });
      return originalFetch(url, options);
    }));
    try {
      mocks.socketAgentName = threadA.agentName;
      const { rerender } = render(<App />);
      await waitFor(() => expect(prReads.some((read) => read.pathname.endsWith("/pr/review") && read.searchParams.get("session") === THREAD_A)).toBe(true));

      fireEvent.click(await screen.findByRole("button", { name: /Second brief/ }));
      await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(THREAD_B));
      mocks.tools.runsById = { [lateRun.runId]: lateRun };
      rerender(<App />);
      await act(async () => {});
      const readLateRun = () => prReads.some((read) => read.pathname.startsWith(`/api/v1/threads/${encodeURIComponent(lateRun.runId)}/pr/`));
      expect(readLateRun()).toBe(false);

      mocks.socketAgentName = threadB.agentName;
      act(() => {
        mocks.onIdentityChange?.();
        rerender(<App />);
      });
      expect(readLateRun()).toBe(false);

      mocks.tools.runsById = { [nextRun.runId]: nextRun };
      rerender(<App />);
      await waitFor(() => expect(prReads.some((read) =>
        read.pathname === `/api/v1/threads/${encodeURIComponent(nextRun.runId)}/pr/review` &&
        read.searchParams.get("session") === THREAD_B,
      )).toBe(true));

      const liveReads = prReads.filter((read) => read.pathname === `/api/v1/threads/${encodeURIComponent(liveRun.runId)}/pr/review`);
      expect(liveReads.map((read) => read.searchParams.get("session"))).toEqual(liveReads.map(() => THREAD_A));
    } finally {
      mocks.onToolEvents = null;
      mocks.tools.runsById = {};
      mocks.tools.resetLocalState.mockReset();
    }
  });
});

describe("bot thread links", () => {
  const research = { id: `cag-${"a".repeat(24)}`, orgId: "self-hosted", slug: "research", version: 1, config: { name: "Research bot", instructions: "Write briefs.", harness: "opencode" } };
  const engineering = { id: `cag-${"e".repeat(24)}`, orgId: "self-hosted", slug: "engineering", version: 1, config: { name: "Engineering bot", instructions: "Review code.", harness: "opencode" } };
  const RESEARCH_THREAD = "11111111-1111-4111-8111-111111111111";
  const ENGINEERING_THREAD = "22222222-2222-4222-8222-222222222222";
  const threads = [
    { id: RESEARCH_THREAD, name: "Competitor brief", agentName: `web:test-operator:${RESEARCH_THREAD}`, createdAt: 3, updatedAt: 3, metadata: { customAgentId: research.id } },
    { id: ENGINEERING_THREAD, name: "Flaky test triage", agentName: `web:test-operator:${ENGINEERING_THREAD}`, createdAt: 2, updatedAt: 2, metadata: { customAgentId: engineering.id } },
  ];
  function stubThreads(sessions = threads) {
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/whoami") return Response.json({ agent: "test-operator", auth: "access" });
      if (path === "/api/custom-agents" && options?.method !== "POST") return Response.json({ agents: [research, engineering] });
      if (path === "/api/sessions" && options?.method === "POST") return Response.json({ status: 201, session: { id: "44444444-4444-4444-8444-444444444444", name: "Research bot", agentName: "web:test-operator:44444444-4444-4444-8444-444444444444", createdAt: 4, updatedAt: 4, metadata: { customAgentId: research.id } } });
      if (path === "/api/sessions" && options?.method !== "POST") return Response.json({ sessions, defaultSessionId: "default" });
      if (/^\/api\/sessions\/[^/]+\/resume$/.test(path)) return Response.json({ session: sessions.find((item) => path.includes(item.id)) ?? null, resumed: true });
      if (path === "/api/agents") return Response.json({ agents: [] });
      if (path === "/api/approvals") return Response.json({ approvals: [], decided: [] });
      if (path.startsWith("/api/runs")) return Response.json({ runs: [] });
      return originalFetch(url, options);
    }));
  }

  it("reopens a linked thread with its bot identity and history, keeping the link", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", `/threads/?session=${RESEARCH_THREAD}`);
    mocks.chat.messages = [{ id: "m1", role: "assistant", parts: [{ type: "text", text: "Annual report history" }] }] as never[];
    stubThreads();
    render(<App />);
    await screen.findByText("Annual report history");
    // The bot labels come from the thread registry, not the open transcript;
    // wait for that surface instead of asserting it the moment chat renders.
    expect((await screen.findAllByText("Research bot")).length).toBeGreaterThan(0);
    expect((await screen.findAllByText("Competitor brief")).length).toBeGreaterThan(0);
    expect(new URLSearchParams(window.location.search).get("session")).toBe(RESEARCH_THREAD);
  });

  it("switches bots through the thread list and rewrites the link with the thread's own bot", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", `/threads/?session=${RESEARCH_THREAD}`);
    mocks.chat.messages = [];
    stubThreads();
    render(<App />);
    await openSidebarThread(/Flaky test triage/, "Engineering bot");
    await waitFor(() => expect(screen.getAllByText("Flaky test triage").length).toBeGreaterThan(1));
    const crumbs = screen.getAllByRole("navigation", { name: "Breadcrumb" }).map((nav) => nav.textContent ?? "").join(" ");
    expect(crumbs).toContain("Engineering bot");
    expect(crumbs).not.toContain("Research bot");
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(ENGINEERING_THREAD));
  });

  it("falls back to the default session when the link names a thread this viewer cannot list", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/?session=33333333-3333-4333-8333-333333333333");
    mocks.chat.messages = [];
    stubThreads();
    render(<App />);
    expect(await screen.findByText(/That thread isn't available to you/)).toBeTruthy();
    await waitFor(() => expect(new URLSearchParams(window.location.search).has("session")).toBe(false));
  });

  it("records a bot thread created from the bot's own row in the address bar", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/custom-agents/");
    mocks.chat.messages = [];
    stubThreads();
    render(<App />);
    const start = await screen.findByRole("button", { name: "New chat with Research bot" }) as HTMLButtonElement;
    await waitFor(() => expect(start.disabled).toBe(false));
    fireEvent.click(start);
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe("44444444-4444-4444-8444-444444444444"));
    expect(fetch).toHaveBeenCalledWith("/api/sessions", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ name: "Research bot", metadata: { customAgentId: research.id } }),
    }));
  });

  it("walks back and forward across bot threads, including the selector-less default session", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/");
    mocks.chat.messages = [];
    stubThreads();
    render(<App />);
    await openSidebarThread(/Flaky test triage/, "Engineering bot");
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(ENGINEERING_THREAD));
    await openSidebarThread(/Competitor brief/, "Research bot");
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(RESEARCH_THREAD));

    await act(async () => { window.history.back(); });
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(ENGINEERING_THREAD));
    expect(screen.getAllByRole("navigation", { name: "Breadcrumb" }).map((nav) => nav.textContent).join(" ")).toContain("Engineering bot");

    await act(async () => { window.history.back(); });
    await waitFor(() => expect(new URLSearchParams(window.location.search).has("session")).toBe(false));
    const defaultCrumbs = screen.getAllByRole("navigation", { name: "Breadcrumb" }).map((nav) => nav.textContent).join(" ");
    expect(defaultCrumbs).not.toContain("Research bot");

    await act(async () => { window.history.forward(); });
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(ENGINEERING_THREAD));
    expect(screen.getAllByRole("navigation", { name: "Breadcrumb" }).map((nav) => nav.textContent).join(" ")).toContain("Engineering bot");
  });

  it("restores a remembered thread by replacing the entry instead of adding one", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    localStorage.setItem("shiba:selected-session", RESEARCH_THREAD);
    window.history.replaceState(null, "", "/threads/");
    mocks.chat.messages = [];
    stubThreads();
    const before = window.history.length;
    render(<App />);
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(RESEARCH_THREAD));
    expect(window.history.length).toBe(before);
  });

  it("lands a ?prompt= handoff in the remembered thread's visible composer without sending", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    localStorage.setItem("shiba:selected-session", RESEARCH_THREAD);
    writeDraft(composerDraftScope("test-operator", "default"), "Default thread draft");
    window.history.replaceState(null, "", "/threads/?prompt=https%3A%2F%2Fexample.com%2Fdocs");
    mocks.chat.messages = [];
    mocks.chat.sendMessage.mockClear();
    stubThreads();
    render(<App />);
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(RESEARCH_THREAD));
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Runtime message" }) as HTMLTextAreaElement).value).toBe("https://example.com/docs"));
    expect(new URLSearchParams(window.location.search).has("prompt")).toBe(false);
    expect(readDraft(composerDraftScope("test-operator", RESEARCH_THREAD))).toBe("https://example.com/docs");
    expect(readDraft(composerDraftScope("test-operator", "default"))).toBe("Default thread draft");
    expect(mocks.chat.sendMessage).not.toHaveBeenCalled();
    expect(vi.mocked(fetch).mock.calls.some(([url, options]) => options?.method === "POST" && /^\/api\/(?:runs|sessions|approvals)/.test(String(url)))).toBe(false);
  });

  it("adds a ?prompt= handoff below the remembered thread's unsent draft instead of replacing it", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    localStorage.setItem("shiba:selected-session", RESEARCH_THREAD);
    writeDraft(composerDraftScope("test-operator", RESEARCH_THREAD), "Unsent research notes");
    window.history.replaceState(null, "", "/threads/?prompt=https%3A%2F%2Fexample.com%2Fdocs");
    mocks.chat.messages = [];
    mocks.chat.sendMessage.mockClear();
    stubThreads();
    render(<App />);
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Runtime message" }) as HTMLTextAreaElement).value).toBe("Unsent research notes\n\nhttps://example.com/docs"));
    expect(new URLSearchParams(window.location.search).get("session")).toBe(RESEARCH_THREAD);
    expect(readDraft(composerDraftScope("test-operator", RESEARCH_THREAD))).toBe("Unsent research notes\n\nhttps://example.com/docs");
    expect(mocks.chat.sendMessage).not.toHaveBeenCalled();
    expect(vi.mocked(fetch).mock.calls.some(([url, options]) => options?.method === "POST" && /^\/api\/(?:runs|sessions|approvals)/.test(String(url)))).toBe(false);
  });

  it("lands the Outputs video handoff in the remembered thread without asking for suggestions", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    localStorage.setItem("shiba:selected-session", RESEARCH_THREAD);
    window.history.replaceState(null, "", `/threads/?${new URLSearchParams({ prompt: "Create a 9:16 video of " })}`);
    mocks.chat.messages = [];
    mocks.chat.sendMessage.mockClear();
    stubThreads();
    render(<App />);
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("session")).toBe(RESEARCH_THREAD));
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Runtime message" }) as HTMLTextAreaElement).value).toBe("Create a 9:16 video of "));
    await act(async () => {});
    expect(mocks.chat.sendMessage).not.toHaveBeenCalled();
    const posts = vi.mocked(fetch).mock.calls.filter(([, options]) => options?.method === "POST").map(([url]) => String(url));
    expect(posts.filter((url) => /\/api\/(runs|sessions|approvals|outputs)|chat-suggestions|video|image/.test(url))).toEqual([]);
  });

  it("replaces a dead thread link instead of leaving it in history", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/threads/?session=33333333-3333-4333-8333-333333333333");
    mocks.chat.messages = [];
    stubThreads();
    const before = window.history.length;
    render(<App />);
    await screen.findByText(/That thread isn't available to you/);
    await waitFor(() => expect(new URLSearchParams(window.location.search).has("session")).toBe(false));
    expect(window.history.length).toBe(before);
  });

  it("rewrites a dead thread reached with Back in place, leaving Forward intact", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    mocks.chat.messages = [];
    // The research thread is gone from this viewer's registry: deleted, or
    // another workspace's. The engineering thread is live.
    stubThreads(threads.filter((thread) => thread.id !== RESEARCH_THREAD));
    window.history.replaceState(null, "", "/threads/?session=" + ENGINEERING_THREAD);
    window.history.pushState(null, "", "/threads/?session=" + RESEARCH_THREAD);
    window.history.pushState(null, "", "/threads/?session=" + ENGINEERING_THREAD);
    render(<App />);
    await waitFor(() => expect(screen.getAllByRole("navigation", { name: "Breadcrumb" }).map((nav) => nav.textContent).join(" ")).toContain("Engineering bot"));

    const pushed = vi.spyOn(window.history, "pushState");
    await act(async () => { window.history.back(); });
    await screen.findByText(/That thread isn't available to you/);
    expect(new URLSearchParams(window.location.search).has("session")).toBe(false);
    expect(screen.getAllByRole("navigation", { name: "Breadcrumb" }).map((nav) => nav.textContent).join(" ")).not.toContain("Engineering bot");
    // Rewriting the dead entry in place is what preserves the Forward entry: a
    // push would spend it. (happy-dom drops the Forward stack on any replace, so
    // this asserts the write the browser honours rather than a forward() walk.)
    expect(pushed).not.toHaveBeenCalled();
    pushed.mockRestore();
  });

  it("recovers an unreadable thread selector reached with Back", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    mocks.chat.messages = [];
    stubThreads();
    window.history.replaceState(null, "", "/threads/");
    render(<App />);
    await act(async () => {});
    await act(async () => {
      window.history.pushState(null, "", "/threads/?session=not-a-thread");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await screen.findByText(/That thread isn't available to you/);
    expect(new URLSearchParams(window.location.search).has("session")).toBe(false);
  });

  it("saves successive library edits with the version the previous save returned", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", `/threads/?session=${RESEARCH_THREAD}`);
    mocks.chat.messages = [];
    const saves: { expectedVersion: number; expected: string[] }[] = [];
    let version = research.version;
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/whoami") return Response.json({ agent: "test-operator", auth: "access" });
      if (path === "/api/sessions" && options?.method !== "POST") return Response.json({ sessions: threads, defaultSessionId: "default" });
      // The list keeps answering the version it was opened with, so only the
      // save's own answer can move the record forward.
      if (path === "/api/custom-agents" && options?.method !== "POST") {
        return Response.json({ agents: [research, engineering] });
      }
      if (path === `/api/custom-agents/${research.id}` && options?.method === "PATCH") {
        const body = JSON.parse(String(options.body)) as { config: { expectedDeliverables?: string[] }; expectedVersion: number };
        saves.push({ expectedVersion: body.expectedVersion, expected: body.config.expectedDeliverables ?? [] });
        version += 1;
        return Response.json({ agent: { ...research, version, config: { ...research.config, expectedDeliverables: body.config.expectedDeliverables } } });
      }
      if (path === "/api/agents") return Response.json({ agents: [] });
      if (path === "/api/approvals") return Response.json({ approvals: [], decided: [] });
      if (path.startsWith("/api/runs")) return Response.json({ runs: [] });
      return originalFetch(url, options);
    }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Show details panel" }));
    fireEvent.click(await screen.findByRole("tab", { name: "Library" }));
    fireEvent.change(await screen.findByLabelText("Add a required output", undefined, { timeout: 10_000 }), { target: { value: "brief.md" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(saves).toHaveLength(1));

    // The second edit runs before any list refetch: it must still send the
    // version the first save returned, or the server refuses it as stale.
    await act(async () => {});
    fireEvent.change(await screen.findByLabelText("Add a required output"), { target: { value: "summary.md" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(saves).toHaveLength(2));
    expect(saves[0]).toEqual({ expectedVersion: 1, expected: ["brief.md"] });
    expect(saves[1]).toEqual({ expectedVersion: 2, expected: ["brief.md", "summary.md"] });
  }, 20000);

  it("leaves a shared room link intact and never attaches a private thread to it", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    const workspaceId = `ws_${"a".repeat(24)}`;
    window.history.replaceState(null, "", `/threads/?workspace=${workspaceId}&room=room_${"b".repeat(24)}`);
    mocks.chat.messages = [];
    stubThreads();
    render(<App />);
    await act(async () => {});
    const params = new URLSearchParams(window.location.search);
    expect(params.get("room")).toBe(`room_${"b".repeat(24)}`);
    expect(params.get("workspace")).toBe(workspaceId);
    expect(params.has("session")).toBe(false);
  });

  it("keeps an unconfirmed link in the address bar and opens it once the registry answers", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", `/threads/?session=${RESEARCH_THREAD}`);
    mocks.chat.messages = [];
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => { finish = resolve; });
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/sessions" && options?.method !== "POST") return pending;
      if (String(url) === "/api/custom-agents" && options?.method !== "POST") return Response.json({ agents: [research, engineering] });
      return originalFetch(url, options);
    }));
    render(<App />);
    await act(async () => {});
    // The followed link is not rewritten before the registry answers.
    expect(new URLSearchParams(window.location.search).get("session")).toBe(RESEARCH_THREAD);
    await act(async () => { finish(Response.json({ sessions: threads, defaultSessionId: "default" })); });
    await waitFor(() => expect(screen.getAllByText("Research bot").length).toBeGreaterThan(0));
    expect(new URLSearchParams(window.location.search).get("session")).toBe(RESEARCH_THREAD);
  });

  it("keeps a shared room's address when Back returns to it", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    const workspaceId = `ws_${"a".repeat(24)}`;
    const roomId = `room_${"b".repeat(24)}`;
    window.history.replaceState(null, "", `/threads/?workspace=${workspaceId}&room=${roomId}`);
    mocks.chat.messages = [];
    stubThreads();
    render(<App />);
    await act(async () => {});
    await act(async () => { window.history.pushState(null, "", "/team/"); });
    await act(async () => { window.history.back(); });
    await waitFor(() => expect(window.location.pathname).toBe("/threads/"));
    const params = new URLSearchParams(window.location.search);
    expect(params.get("room")).toBe(roomId);
    expect(params.get("workspace")).toBe(workspaceId);
  });

  it("drops the private thread selector inside a team workspace", async () => {
    const id = `ws_${"a".repeat(24)}`;
    const actor = "owner@example.com";
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, id);
    window.history.replaceState(null, "", `/threads/?session=${RESEARCH_THREAD}`);
    mocks.chat.messages = [];
    stubThreads();
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url) === "/api/whoami") return Response.json({ agent: actor, auth: "better-auth" });
      if (String(url) === "/api/workspaces") return Response.json({ workspaces: [{ workspaceId: id, name: "Design team", version: 1, createdAt: 1,
        membership: { workspaceId: id, userId: actor, role: "owner", version: 1, joinedAt: 1 } }] });
      return originalFetch(url, options);
    }));
    render(<App />);
    await waitFor(() => expect(new URLSearchParams(window.location.search).has("session")).toBe(false));
  });
});

describe("Work approval receipts survive refresh and Back", () => {
  const run = (runId: string, approvalId: string, summary: string) => ({ runId, task: "SAME_TEXT_TASK", status: "completed", repoUrl: "", sandboxId: "fixture-sandbox", baseBranch: "main", publishPullRequest: false, generation: 1, createdAt: 1, updatedAt: 2, summary, approval: { approvalId } });
  const decided = (approvalId: string, status: "approved" | "rejected", task: string) => ({ approvalId, threadKey: "fixture-thread", task, repoUrl: "", createdAt: 1, decidedAt: 2, kind: "run", status });
  function stub(body: { runs?: unknown[]; approvals?: unknown[]; decided?: unknown[]; decision?: unknown; approvalsDelayMs?: number; runsDelayMs?: number }) {
    const originalFetch = fetch;
    const later = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/approvals" && options?.method === "POST") return Response.json(body.decision ?? { result: "unknown" });
      if (path === "/api/approvals" && !options?.method) { await later(body.approvalsDelayMs); return Response.json({ approvals: body.approvals ?? [], decided: body.decided ?? [] }); }
      if (path.startsWith("/api/runs") && !options?.method) { await later(body.runsDelayMs); return Response.json({ runs: body.runs ?? [] }); }
      return originalFetch(url, options);
    }));
  }
  const posted = () => vi.mocked(fetch).mock.calls.filter(([, options]) => options?.method === "POST" && (options.body ? String(options.body).includes("approvalId") : false));

  it("restores an approval receipt to its exact linked run with a replaced entry and no decision POST", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/work/?view=board&task=gate-a&taskKind=approval&tab=approval");
    const entries = window.history.length;
    stub({ runs: [run("decoy-run", "gate-b", "DECOY_OUTPUT"), run("linked-run", "gate-a", "LINKED_OUTPUT")], decided: [decided("gate-a", "approved", "SAME_TEXT_TASK")] });
    render(<App />);
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("task")).toBe("linked-run"));
    expect(new URLSearchParams(window.location.search).get("taskKind")).toBe("run");
    expect(window.location.pathname).toBe("/work/");
    expect(window.history.length).toBe(entries);
    const inspector = await screen.findByRole("dialog", { name: "Work inspector: SAME_TEXT_TASK" });
    fireEvent.click(within(inspector).getByRole("tab", { name: "Output" }));
    expect(await screen.findByText("LINKED_OUTPUT")).toBeTruthy();
    expect(screen.queryByText("DECOY_OUTPUT")).toBeNull();
    expect(posted()).toHaveLength(0);
  });

  it("keeps a decided approval without a run open on its server-recorded outcome", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/work/?view=board&task=gate-c&taskKind=approval&tab=approval");
    stub({ decided: [decided("gate-c", "rejected", "REJECTED_RECEIPT")] });
    render(<App />);
    const inspector = await screen.findByRole("dialog", { name: "Work inspector: REJECTED_RECEIPT" });
    expect(within(inspector).getAllByText("Rejected").length).toBeGreaterThan(1);
    expect(within(inspector).queryByRole("button", { name: "Approve" })).toBeNull();
    expect(within(inspector).queryByText(/sandbox starting/)).toBeNull();
    expect(new URLSearchParams(window.location.search).get("task")).toBe("gate-c");
    expect(posted()).toHaveLength(0);
  });

  const runsAnswered = async () => {
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).startsWith("/api/runs"))).toBe(true));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
  };

  it("fails closed when more than one run claims the same approval", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/work/?view=board&task=gate-d&taskKind=approval&tab=approval");
    stub({ runs: [run("first-run", "gate-d", "FIRST_OUTPUT"), run("second-run", "gate-d", "SECOND_OUTPUT")], decided: [decided("gate-d", "approved", "AMBIGUOUS_RECEIPT")] });
    render(<App />);
    expect(await screen.findByText(/more than one run/)).toBeTruthy();
    await runsAnswered();
    expect(new URLSearchParams(window.location.search).get("task")).toBe("gate-d");
    expect(new URLSearchParams(window.location.search).get("taskKind")).toBe("approval");
    expect(posted()).toHaveLength(0);
  });

  it.each([
    ["an email receipt", { ...decided("mail-1", "approved", "MAIL_RECEIPT"), kind: "email_send" }],
    ["a rejected receipt", decided("mail-1", "rejected", "MAIL_RECEIPT")],
  ])("keeps %s when a stale run names its approval id", async (_label, receipt) => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/work/?view=board&task=mail-1&taskKind=approval&tab=approval");
    stub({ runs: [{ ...run("stale-run", "mail-1", "STALE_OUTPUT"), task: "STALE_RUN" }], decided: [receipt] });
    render(<App />);
    await screen.findByRole("dialog", { name: "Work inspector: MAIL_RECEIPT" });
    await runsAnswered();
    expect(new URLSearchParams(window.location.search).get("task")).toBe("mail-1");
    expect(screen.queryByRole("dialog", { name: "Work inspector: STALE_RUN" })).toBeNull();
  });

  it.each([
    ["runs answer first", { approvalsDelayMs: 300 }],
    ["approvals answer first", { runsDelayMs: 300 }],
  ])("keeps a decided email receipt against a stale run when %s", async (_label, delays) => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/work/?view=board&task=mail-2&taskKind=approval&tab=approval");
    stub({ ...delays, runs: [{ ...run("stale-run", "mail-2", "STALE_OUTPUT"), task: "STALE_RUN" }], decided: [{ ...decided("mail-2", "approved", "MAIL_RECEIPT_2"), kind: "email_send" }] });
    render(<App />);
    await screen.findByRole("dialog", { name: "Work inspector: MAIL_RECEIPT_2" }, { timeout: 3000 });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 400)); });
    expect(new URLSearchParams(window.location.search).get("task")).toBe("mail-2");
    expect(screen.queryByRole("dialog", { name: "Work inspector: STALE_RUN" })).toBeNull();
  });

  it("keeps the receipt URL and the ambiguity notice when no receipt is listed", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/work/?view=board&task=gate-g&taskKind=approval&tab=approval");
    stub({ runs: [run("first-run", "gate-g", "FIRST_OUTPUT"), run("second-run", "gate-g", "SECOND_OUTPUT")] });
    render(<App />);
    expect(await screen.findByText(/more than one run/)).toBeTruthy();
    await runsAnswered();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 200)); });
    expect(new URLSearchParams(window.location.search).get("task")).toBe("gate-g");
    expect(screen.queryByText(/isn't available in this workspace/)).toBeNull();
    expect(screen.getByText(/more than one run/)).toBeTruthy();
  });

  it("resolves an already-loaded linked run when Back or Forward restores a receipt inside Work", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/work/?view=board&task=gate-e&taskKind=approval&tab=approval");
    stub({ runs: [run("run-f", "gate-f", "RUN_F_OUTPUT")], decided: [decided("gate-e", "rejected", "RECEIPT_E"), decided("gate-f", "approved", "SAME_TEXT_TASK")] });
    render(<App />);
    await screen.findByRole("dialog", { name: "Work inspector: RECEIPT_E" });
    await runsAnswered();
    const answered = vi.mocked(fetch).mock.calls.length;
    await act(async () => {
      window.history.pushState(null, "", "/work/?view=board&task=gate-f&taskKind=approval&tab=approval");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("task")).toBe("run-f"));
    expect(vi.mocked(fetch).mock.calls.slice(answered).some(([url]) => String(url).startsWith("/api/runs"))).toBe(false);
    expect(posted()).toHaveLength(0);
  });

  it("shows a queued decision as queued on the Work receipt", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/work/?view=board&task=gate-q&taskKind=approval&tab=approval");
    stub({ approvals: [{ approvalId: "gate-q", threadKey: "fixture-thread", task: "QUEUED_RECEIPT", repoUrl: "https://github.com/fixture/repo", createdAt: 1, kind: "run", status: "pending" }], decision: { result: "queued", code: "repo_claim_queued" } });
    render(<App />);
    const inspector = await screen.findByRole("dialog", { name: "Work inspector: QUEUED_RECEIPT" });
    fireEvent.click(within(inspector).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(await within(inspector).findByText(/queued behind another run/)).toBeTruthy();
    expect(within(inspector).queryByText(/sandbox starting/)).toBeNull();
  });

  it("replaces an unknown receipt link without leaking a title or adding history", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/work/?view=board&task=ghost-gate&taskKind=approval&tab=approval");
    const entries = window.history.length;
    stub({ runs: [run("other-run", "other-gate", "OTHER_OUTPUT")] });
    render(<App />);
    await waitFor(() => expect(new URLSearchParams(window.location.search).has("task")).toBe(false));
    expect(new URLSearchParams(window.location.search).get("view")).toBe("board");
    expect(window.history.length).toBe(entries);
    expect(await screen.findByText(/That item isn't available in this workspace/)).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(posted()).toHaveLength(0);
  });
});

describe("boot reads shared between loaders", () => {
  const fetched = (match: (path: string) => boolean) =>
    vi.mocked(fetch).mock.calls.filter(([url]) => match(String(url))).length;
  const isRuns = (path: string) => path === "/api/runs" || path.startsWith("/api/runs?");
  const isTasks = (path: string) => path.startsWith("/api/tasks");
  const isApprovals = (path: string) => path === "/api/approvals";
  const settleBoot = async () => {
    render(<App />);
    await waitFor(() => expect(fetched(isRuns)).toBeGreaterThan(0));
    await waitFor(() => expect(fetched(isApprovals)).toBeGreaterThan(0));
    await waitFor(() => expect(fetched(isTasks)).toBeGreaterThan(0));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
  };

  it("loads each boot resource once", async () => {
    window.history.replaceState(null, "", "/threads/");
    await settleBoot();
    expect(fetched((path) => path === "/api/setup/status")).toBe(1);
    expect(fetched((path) => path === "/api/custom-agents")).toBe(1);
    expect(fetched(isApprovals)).toBe(1);
    expect(fetched(isTasks)).toBe(1);
  }, 20_000);

  it("reads runs, tasks and approvals again when a socket hint lands right after they settled", async () => {
    window.history.replaceState(null, "", "/threads/");
    await settleBoot();
    const before = { runs: fetched(isRuns), tasks: fetched(isTasks), approvals: fetched(isApprovals) };
    await act(async () => { mocks.onStateUpdate?.(); });
    await waitFor(() => {
      expect(fetched(isRuns)).toBeGreaterThan(before.runs);
      expect(fetched(isTasks)).toBeGreaterThan(before.tasks);
      expect(fetched(isApprovals)).toBeGreaterThan(before.approvals);
    });
  }, 20_000);

  it("stops the tasks poll in a hidden tab and reads again when the tab is shown", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const show = async (state: DocumentVisibilityState) => {
      visibility.mockReturnValue(state);
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    };
    try {
      window.history.replaceState(null, "", "/threads/");
      await settleBoot();
      const shown = fetched(isTasks);
      await act(async () => { await vi.advanceTimersByTimeAsync(6_000); });
      expect(fetched(isTasks)).toBeGreaterThan(shown);
      await show("hidden");
      const hidden = fetched(isTasks);
      await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
      expect(fetched(isTasks)).toBe(hidden);
      await show("visible");
      expect(fetched(isTasks)).toBeGreaterThan(hidden);
    } finally {
      visibility.mockRestore();
      vi.useRealTimers();
    }
  }, 20_000);

  it("reads each list once when a hidden tab returns with both events", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    try {
      window.history.replaceState(null, "", "/threads/");
      await settleBoot();
      visibility.mockReturnValue("hidden");
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await vi.advanceTimersByTimeAsync(20_000); });
      const paths = [isRuns, isTasks, isApprovals, (path: string) => path === "/api/providers", (path: string) => path === "/api/setup/status"];
      const before = paths.map(fetched);
      visibility.mockReturnValue("visible");
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await vi.advanceTimersByTimeAsync(20); });
      await act(async () => { window.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(200); });
      expect(paths.map(fetched)).toEqual(before.map((count) => count + 1));
    } finally {
      visibility.mockRestore();
      vi.useRealTimers();
    }
  }, 20_000);

  it("reads the model settings and projects when a thread first opens, not on Home", async () => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    window.history.replaceState(null, "", "/dashboard/");
    render(<App />);
    await waitFor(() => expect(fetched(isApprovals)).toBeGreaterThan(0));
    const picker = (path: string) => ["/api/model-config", "/api/memory/projects", "/api/custom-endpoints"].includes(path);
    expect(fetched(picker)).toBe(0);
    await act(async () => {
      window.history.pushState(null, "", "/threads/");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await waitFor(() => expect(fetched(picker)).toBe(3));
    expect(fetched((path) => path === "/api/model-config")).toBe(1);
  }, 20_000);

  it("rechecks setup status and providers when the window regains focus right after boot", async () => {
    window.history.replaceState(null, "", "/threads/");
    await settleBoot();
    const providers = () => fetched((path) => path === "/api/providers");
    const before = { providers: providers(), setup: fetched((path) => path === "/api/setup/status") };
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await waitFor(() => {
      expect(providers()).toBeGreaterThan(before.providers);
      expect(fetched((path) => path === "/api/setup/status")).toBeGreaterThan(before.setup);
    });
  }, 20_000);
  it("reads the unscoped runs list again after a hint when the session-scoped read falls back to it", async () => {
    window.history.replaceState(null, "", "/threads/");
    localStorage.setItem("shiba:selected-session", "thread-two");
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/sessions" && !options?.method) return Response.json({ sessions: [{ id: "thread-two", name: "Thread two", agentName: "agent-two", updatedAt: 1 }] });
      if (path.startsWith("/api/runs?session=thread-two")) return new Response("not found", { status: 404 });
      return originalFetch(url, options);
    }));
    const unscoped = () => fetched((path) => path === "/api/runs?view=summary");
    render(<App />);
    await waitFor(() => expect(unscoped()).toBeGreaterThan(0));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    const before = unscoped();
    await act(async () => { mocks.onStateUpdate?.(); });
    await waitFor(() => expect(unscoped()).toBeGreaterThan(before));
  }, 20_000);

  describe("workspace push channel", () => {
    const runsRead = () => fetched(isRuns);
    const settleWithChannel = async () => {
      window.history.replaceState(null, "", "/threads/");
      await settleBoot();
      expect(mocks.workspaceEvents).toBeDefined();
      return runsRead();
    };

    it("reads runs again on a reconnect", async () => {
      const before = await settleWithChannel();
      await act(async () => { mocks.workspaceEvents?.onReconnect?.(); });
      await waitFor(() => expect(runsRead()).toBeGreaterThan(before));
    }, 20_000);

    it.each(["run.updated", "approval.decided", "ask_user.answered"])("reads runs again on a %s event", async (kind) => {
      const before = await settleWithChannel();
      await act(async () => { mocks.workspaceEvents?.onEvent?.({ kind } as never); });
      await waitFor(() => expect(runsRead()).toBeGreaterThan(before));
    }, 20_000);

    it("ignores events that do not touch runs or approvals", async () => {
      const before = await settleWithChannel();
      await act(async () => { mocks.workspaceEvents?.onEvent?.({ kind: "note.updated" } as never); });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
      expect(runsRead()).toBe(before);
    }, 20_000);
  });

  describe("account boundary", () => {
    const probeReads = () => fetched((path) => path === "/api/probe");
    const stubWhoami = (current: () => string) => {
      const originalFetch = fetch;
      vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
        if (String(url) === "/api/whoami") return Response.json({ agent: current(), auth: "better-auth" });
        if (String(url) === "/api/probe") return new Promise<Response>(() => {});
        return originalFetch(url, options);
      }));
    };
    const seedProbe = async () => {
      void fetchSharedGet("/api/probe");
      void fetchSharedGet("/api/probe");
      expect(probeReads()).toBe(1);
    };

    it("drops shared reads before a different verified account can join them", async () => {
      let actor = "a@example.com";
      const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
      stubWhoami(() => actor);
      try {
        window.history.replaceState(null, "", "/threads/");
        await settleBoot();
        await seedProbe();
        actor = "b@example.com";
        await act(async () => { window.dispatchEvent(new Event("online")); });
        await waitFor(() => expect(reload).toHaveBeenCalledOnce());
        void fetchSharedGet("/api/probe");
        expect(probeReads()).toBe(2);
      } finally { reload.mockRestore(); }
    }, 20_000);

    it("drops shared reads on sign-out, so signing in again never reuses the old read", async () => {
      const { authClient } = await import("./auth-client");
      vi.mocked(authClient.signOut).mockResolvedValue({} as never);
      stubWhoami(() => "a@example.com");
      window.history.replaceState(null, "", "/threads/");
      await settleBoot();
      await seedProbe();
      fireEvent.click((await screen.findAllByRole("button", { name: /a@example\.com · workspace|Workspace profile/ }))[0]!);
      fireEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));
      await waitFor(() => expect(authClient.signOut).toHaveBeenCalled());
      await waitFor(() => expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url) === "/api/whoami").length).toBeGreaterThan(1));
      void fetchSharedGet("/api/probe");
      expect(probeReads()).toBe(2);
    }, 20_000);
  });
});

describe("Needs you", () => {
  const teamId = `ws_${"a".repeat(24)}`, actor = "member@example.com";
  const problem = { id: "delegation:h1", kind: "delegation", severity: "warning", state: "not-started", title: "Mira did not start the work", detail: "", createdAt: 1, updatedAt: 1, target: { surface: "threads", roomId: "r1", handoffId: "h1" } };
  const stub = (team: boolean) => {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true");
    if (team) localStorage.setItem(`shiba:team-workspace:${encodeURIComponent(actor)}`, teamId);
    const originalFetch = fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const path = String(url);
      if (path === "/api/whoami") return Response.json(team ? { agent: actor, auth: "better-auth", teamMember: true } : { agent: actor, auth: "access" });
      if (path === "/api/workspaces") return Response.json({ workspaces: team ? [{ workspaceId: teamId, name: "Design team", version: 1, createdAt: 1, membership: { workspaceId: teamId, userId: actor, role: "owner", version: 1, joinedAt: 1 } }] : [] });
      if (path === `/api/workspaces/${teamId}/work`) return Response.json({ workspaceId: teamId, currentActorId: `human:${actor}`, truncated: false, tasks: [{ workspaceId: teamId, id: "task_1", roomId: "", roomTitle: "", title: "Pricing page copy", assigneeKind: "agent", status: "in-review", reviewerId: `human:${actor}`, updatedAt: 9 }] });
      if (path === "/api/approvals") return Response.json({ approvals: [{ approvalId: "gate", threadKey: "t", task: "Ship the receipt fix", repoUrl: "https://github.com/acme/shop", createdAt: 1, kind: "run", status: "pending" }], decided: [] });
      if (path === "/api/operational-inbox") return Response.json({ generatedAt: 1, truncated: false, counts: {}, items: [problem] });
      return originalFetch(url, options);
    }));
  };
  it.each([
    ["a person", false, "/operations/", "Ship the receipt fix"],
    ["a person", false, "/approvals/", "Ship the receipt fix"],
    ["a team", true, "/operations/", "Pricing page copy"],
    ["a team", true, "/approvals/", "Pricing page copy"],
  ])("opens the one page for %s (team: %s) from %s, with the same count in the menu", async (_who, team, address, waiting) => {
    window.history.replaceState(null, "", address);
    stub(team);
    render(<App />);
    expect(await screen.findByRole("heading", { level: 1, name: "Needs you" })).toBeTruthy();
    expect(await screen.findByText("2 open")).toBeTruthy();
    const list = screen.getByRole("list", { name: "Needs you" });
    expect(within(list).getAllByText(waiting).length).toBeGreaterThan(0);
    expect(within(list).getByText("Mira did not start the work")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Agents ?, 2 waiting$/ }).getAttribute("aria-current")).toBe("true");
    expect(screen.getByRole("button", { name: /^Needs you ?2$/ }).getAttribute("aria-current")).toBe("page");
    expect(screen.queryByText(/personal workspace to/i)).toBeNull();
  }, 20_000);

  it("opens a team task in Work", async () => {
    window.history.replaceState(null, "", "/operations/");
    stub(true);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Open task: Pricing page copy" }));
    expect(await screen.findByLabelText("Task details")).toBeTruthy();
    expect(new URLSearchParams(window.location.search).get("task")).toBe("task_1");
  }, 20_000);
});

describe("view code that arrives late or never", () => {
  /** An app whose `file` loads only when the returned `arrive` runs. */
  const appWithLate = async (file: string) => {
    let arrive!: () => void;
    const code = new Promise<void>((resolve) => { arrive = resolve; });
    vi.resetModules();
    vi.doMock(file, async (importOriginal) => { await code; return importOriginal(); });
    const { App: ColdApp } = await import("./app");
    return { ColdApp, arrive };
  };
  beforeEach(() => localStorage.setItem(ONBOARDING_DISMISSED_KEY, "true"));

  it("opens the hire form when Add an agent is pressed before the roster code arrives", async () => {
    window.history.replaceState(null, "", "/custom-agents/");
    const { ColdApp, arrive } = await appWithLate("./components/CustomAgentsView");
    try {
      render(<ColdApp />);
      fireEvent.click(await screen.findByRole("button", { name: "Add an agent" }));
      arrive();
      expect(await screen.findByLabelText("Name")).toBeTruthy();
    } finally {
      vi.doUnmock("./components/CustomAgentsView");
    }
  }, 20_000);

  it("loads the code of the other pages only after the page that the person opened", async () => {
    window.history.replaceState(null, "", "/files/");
    vi.stubGlobal("requestIdleCallback", (run: () => void) => { run(); return 1; });
    vi.stubGlobal("cancelIdleCallback", () => {});
    const { ColdApp, arrive } = await appWithLate("./components/knowledge/FilesView");
    const loadOther = vi.fn();
    vi.doMock("./components/ShortcutsDialog", (importOriginal) => { loadOther(); return importOriginal(); });
    try {
      render(<ColdApp />);
      await screen.findByText("Loading…");
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect(loadOther).not.toHaveBeenCalled();
      arrive();
      await waitFor(() => expect(loadOther).toHaveBeenCalled());
    } finally {
      vi.doUnmock("./components/knowledge/FilesView");
      vi.doUnmock("./components/ShortcutsDialog");
    }
  }, 20_000);

  it("does not pull a person back to the conversation from the view they opened meanwhile", async () => {
    window.history.replaceState(null, "", "/work/?tab=swarm");
    const { ColdApp, arrive } = await appWithLate("./components/StepTimeline");
    try {
      render(<ColdApp />);
      fireEvent.change(await screen.findByLabelText(/Linear link, Sentry link/), { target: { value: "Fix the login bug" } });
      fireEvent.click(screen.getByRole("button", { name: "Use as task" }));
      await act(async () => {
        window.history.pushState(null, "", "/files/");
        window.dispatchEvent(new PopStateEvent("popstate"));
      });
      const address = window.location.pathname;
      await act(async () => {
        arrive();
        await import("./components/StepTimeline");
      });
      expect(window.location.pathname).toBe(address);
      expect(address).not.toBe("/threads/");
    } finally {
      vi.doUnmock("./components/StepTimeline");
    }
  }, 20_000);

  it("keeps the page when the code of the closed model dialog cannot load", async () => {
    vi.resetModules();
    vi.doMock("./components/ConnectModelDialog", () => { throw new Error("chunk failed"); });
    try {
      const { App: ColdApp } = await import("./app");
      render(<ColdApp />);
      expect(await screen.findByRole("group", { name: "Work views" })).toBeTruthy();
      await act(async () => { await import("./components/ConnectModelDialog").catch(() => {}); });
      expect(screen.getByRole("group", { name: "Work views" })).toBeTruthy();
    } finally {
      vi.doUnmock("./components/ConnectModelDialog");
    }
  }, 20_000);
});
