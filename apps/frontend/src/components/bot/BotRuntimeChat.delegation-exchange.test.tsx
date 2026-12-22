// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EmployeeRuntimeDelegation, EmployeeRuntimeDelegationExchange } from "@shiba/shared";
import { BotRuntimeChat } from "./BotRuntimeChat";
import { DelegationExchangeCard } from "./DelegationExchangeCard";

vi.setConfig({ testTimeout: 15_000 });

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const workspaceId = `ws_${"a".repeat(24)}`;
const delegation: EmployeeRuntimeDelegation = {
  id: `del_${"a".repeat(24)}`, conversationId: "thread-1", parentExecutionId: "run_1", childEmployeeId: "child-1", childConversationId: `delegation:${"b".repeat(40)}`,
  status: "completed", task: "Research the release-risk tradeoffs", result: "Two risks stand out.",
  lineage: { delegationId: "del_1", rootDelegationId: "del_1", parentDelegationId: null, hop: 2, employeePath: ["agent-1", "child-1"] },
  permissionCeiling: ["mcp:shiba:run_status", "mcp:shiba:send_email"], createdAt: 1, updatedAt: 2,
};
const exchange: EmployeeRuntimeDelegationExchange = {
  delegation: {
    id: delegation.id, status: "completed", hop: 2, maxHops: 6, task: delegation.task, permissionCeiling: delegation.permissionCeiling,
    result: "Two risks stand out.", createdAt: 1, updatedAt: 2,
    asker: { employeeId: "agent-1", name: "Workspace Chief" }, target: { employeeId: "child-1", name: "Research Analyst", archived: false },
  },
  messages: [
    { id: "m1", role: "user", content: "Research the release-risk tradeoffs", createdAt: 1 },
    { id: "m2", role: "assistant", content: "Two risks stand out: rollout order and rollback time.", createdAt: 2 },
  ],
};

function stubFetch(exchangeResponse: () => Response) {
  const calls: Array<{ path: string; init?: RequestInit }> = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    calls.push({ path, init });
    if (path.includes("/runtime/state")) return Response.json({ conversationId: "thread-1", messages: [], memories: [], executions: [], delegations: [delegation] });
    if (path.includes("/runtime/delegation")) return exchangeResponse();
    throw new Error(`unexpected fetch ${path}`);
  }));
  return calls;
}

const cardStatus = () => within(screen.getByLabelText("Employee delegation activity")).getByRole("status");
const mount = () => render(<BotRuntimeChat agentId="agent-1" workspaceId={workspaceId} conversationId="thread-1" employee={{ id: "agent-1", name: "Workspace Chief" }} employeeNames={{ "child-1": "Research Analyst" }} />);

describe("BotRuntimeChat delegation exchange", () => {
  it("reads as 'A asked B' with the task, status, hop and the inherited permission list", async () => {
    stubFetch(() => Response.json(exchange));
    mount();
    const activity = await screen.findByLabelText("Employee delegation activity");
    expect(activity.textContent).toContain("Workspace Chief asked Research Analyst");
    expect(activity.textContent).toContain("completed");
    expect(activity.textContent).toContain("Research the release-risk tradeoffs");
    expect(activity.textContent).toContain("hop 2");
    expect(activity.textContent).toContain("2 inherited permissions");
    expect(activity.textContent).toContain("run status, send email");
  });

  it("opens the exchange from the read route in the caller's workspace, and closes it again", async () => {
    const calls = stubFetch(() => Response.json(exchange));
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Open exchange" }));
    const section = await screen.findByLabelText("Exchange between Workspace Chief and Research Analyst");
    await waitFor(() => expect(within(section).getByText("Workspace Chief asked")).toBeTruthy());
    expect(section.textContent).toContain("Research Analyst answered");
    expect(section.textContent).toContain("rollout order and rollback time");
    expect(screen.getByLabelText("Employee delegation activity").textContent).toContain("hop 2 of 6");
    const read = calls.find((call) => call.path.includes("/runtime/delegation"));
    expect(read?.path).toBe(`/api/custom-agents/agent-1/runtime/delegation?delegationId=${delegation.id}&conversationId=thread-1`);
    expect(new Headers(read?.init?.headers).get("X-Shiba-Workspace")).toBe(workspaceId);
    fireEvent.click(screen.getByRole("button", { name: "Close exchange" }));
    expect(screen.queryByLabelText("Exchange between Workspace Chief and Research Analyst")).toBeNull();
  });

  it("survives a reload: a fresh mount lists the delegation from state and reads the exchange again", async () => {
    const calls = stubFetch(() => Response.json(exchange));
    const first = mount();
    fireEvent.click(await screen.findByRole("button", { name: "Open exchange" }));
    await screen.findByLabelText("Exchange between Workspace Chief and Research Analyst");
    first.unmount();
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Open exchange" }));
    await screen.findByText("Research Analyst answered");
    expect(calls.filter((call) => call.path.includes("/runtime/delegation"))).toHaveLength(2);
  });

  it("says the exchange isn't available when the route answers 404, without showing anything else", async () => {
    stubFetch(() => Response.json({ ok: false, error: "not_found" }, { status: 404 }));
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Open exchange" }));
    expect(await screen.findByText("This exchange isn't available to you.")).toBeTruthy();
    expect(screen.queryByText("Research Analyst answered")).toBeNull();
  });

  it("shows nothing from an unavailable exchange: no section, body, task or ids", async () => {
    stubFetch(() => Response.json({ ok: false, error: "not_found", task: "SECRET-TASK", childConversationId: "SECRET-CHILD" }, { status: 404 }));
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Open exchange" }));
    await screen.findByText("This exchange isn't available to you.");
    expect(screen.queryByLabelText(/^Exchange between/)).toBeNull();
    const card = screen.getByLabelText("Employee delegation activity");
    expect(card.textContent).not.toContain("SECRET");
    expect(card.textContent).not.toContain(delegation.childConversationId);
    expect(cardStatus().textContent).toBe("This exchange isn't available to you.");
  });

  it("treats a 403 as a failed read, with no status code or body shown", async () => {
    stubFetch(() => Response.json({ error: "forbidden", detail: "SECRET-DETAIL" }, { status: 403 }));
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Open exchange" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("The exchange couldn't be loaded. Try again.");
    expect(screen.getByLabelText("Employee delegation activity").textContent).not.toMatch(/403|SECRET/);
    expect(screen.queryByLabelText(/^Exchange between/)).toBeNull();
  });

  it("prefers the names the server returns and marks an archived target", async () => {
    stubFetch(() => Response.json({ ...exchange, delegation: { ...exchange.delegation, asker: { employeeId: "agent-1", name: "Chief of Staff" }, target: { employeeId: "child-1", name: "Retired Analyst", archived: true } } }));
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Open exchange" }));
    const section = await screen.findByLabelText("Exchange between Chief of Staff and Retired Analyst (archived)");
    expect(section.textContent).toContain("Chief of Staff asked");
    expect(section.textContent).toContain("Retired Analyst (archived) answered");
    expect(screen.getByLabelText("Employee delegation activity").textContent).toContain("Chief of Staff asked Retired Analyst (archived)");
  });

  it("points the toggle at the open exchange and announces loading through a live region that is already mounted", async () => {
    let release: (response: Response) => void = () => undefined;
    stubFetch(() => { throw new Error("unused"); });
    const calls = vi.mocked(fetch);
    calls.mockImplementation(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.includes("/runtime/state")) return Response.json({ conversationId: "thread-1", messages: [], memories: [], executions: [], delegations: [delegation] });
      return new Promise<Response>((resolve) => { release = resolve; });
    });
    mount();
    const toggle = await screen.findByRole("button", { name: "Open exchange" });
    const status = cardStatus();
    expect(status.textContent).toBe("");
    fireEvent.click(toggle);
    await waitFor(() => expect(status.textContent).toBe("Loading exchange…"), { timeout: 10_000 });
    expect(cardStatus()).toBe(status);
    release(Response.json(exchange));
    const section = await screen.findByLabelText("Exchange between Workspace Chief and Research Analyst");
    expect(screen.getByRole("button", { name: "Close exchange" }).getAttribute("aria-controls")).toBe(section.id);
  });

  it("stays closed when the exchange arrives after the person closed it", async () => {
    let release: (response: Response) => void = () => undefined;
    stubFetch(() => { throw new Error("unused"); });
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).includes("/runtime/state")) return Response.json({ conversationId: "thread-1", messages: [], memories: [], executions: [], delegations: [delegation] });
      return new Promise<Response>((resolve) => { release = resolve; });
    });
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Open exchange" }));
    fireEvent.click(await screen.findByRole("button", { name: "Close exchange" }));
    release(Response.json(exchange));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByLabelText(/^Exchange between/)).toBeNull();
    expect(screen.getByRole("button", { name: "Open exchange" })).toBeTruthy();
  });

  it("shows the newest answer when an earlier open resolves after a later one (open, close, open)", async () => {
    const pending: Array<(response: Response) => void> = [];
    stubFetch(() => { throw new Error("unused"); });
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).includes("/runtime/state")) return Response.json({ conversationId: "thread-1", messages: [], memories: [], executions: [], delegations: [delegation] });
      if (String(input) === "/api/employee-tools/approvals") return Response.json({ approvals: [] });
      return new Promise<Response>((resolve) => { pending.push(resolve); });
    });
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Open exchange" }));
    fireEvent.click(await screen.findByRole("button", { name: "Close exchange" }));
    fireEvent.click(screen.getByRole("button", { name: "Open exchange" }));
    await waitFor(() => expect(pending).toHaveLength(2));
    const newer = { ...exchange, messages: [{ id: "m9", role: "assistant" as const, content: "NEWER ANSWER", createdAt: 9 }] };
    const older = { ...exchange, messages: [{ id: "m8", role: "assistant" as const, content: "OLDER ANSWER", createdAt: 8 }] };
    pending[1]?.(Response.json(newer));
    await screen.findByText("NEWER ANSWER");
    pending[0]?.(Response.json(older));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText("OLDER ANSWER")).toBeNull();
    expect(screen.getByText("NEWER ANSWER")).toBeTruthy();
  });

  it.each([
    ["conversation", { conversationId: "thread-2" }],
    ["workspace", { workspaceId: `ws_${"c".repeat(24)}` }],
    ["employee", { agentId: "agent-2", employee: { id: "agent-2", name: "Other Chief" } }],
  ])("closes the card and drops a pending read when the %s changes", async (_label, change) => {
    let release: (response: Response) => void = () => undefined;
    stubFetch(() => { throw new Error("unused"); });
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).includes("/runtime/state")) return Response.json({ conversationId: "thread-1", messages: [], memories: [], executions: [], delegations: [delegation] });
      return new Promise<Response>((resolve) => { release = resolve; });
    });
    const props = { agentId: "agent-1", workspaceId, conversationId: "thread-1", employee: { id: "agent-1", name: "Workspace Chief" }, employeeNames: { "child-1": "Research Analyst" } };
    const view = render(<BotRuntimeChat {...props} />);
    fireEvent.click(await screen.findByRole("button", { name: "Open exchange" }));
    await waitFor(() => expect(cardStatus().textContent).toBe("Loading exchange…"), { timeout: 10_000 });
    view.rerender(<BotRuntimeChat {...props} {...change} />);
    release(Response.json(exchange));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByLabelText(/^Exchange between/)).toBeNull();
    expect(screen.queryByText("Research Analyst answered")).toBeNull();
    expect(screen.queryByRole("button", { name: "Close exchange" })).toBeNull();
  });

  it("reports a failed read and lets the person try again", async () => {
    let attempts = 0;
    stubFetch(() => (++attempts === 1 ? Response.json({ error: "boom" }, { status: 500 }) : Response.json(exchange)));
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Open exchange" }));
    expect((await screen.findByRole("alert")).textContent).toContain("couldn't be loaded");
    expect(screen.queryByRole("button", { name: "Close exchange" })).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" }).getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Research Analyst answered")).toBeTruthy();
    expect(attempts).toBe(2);
    expect(screen.getByRole("alert").textContent).toBe("");
  });

  it("scrolls the opened transcript into view", async () => {
    stubFetch(() => Response.json(exchange));
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Open exchange" }));
    const section = await screen.findByLabelText("Exchange between Workspace Chief and Research Analyst");
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
    expect(scrollIntoView.mock.instances[0]).toBe(section);
  });

  it("names a delegation with no inherited tools as conversation only", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ conversationId: "thread-1", messages: [], memories: [], executions: [], delegations: [{ ...delegation, permissionCeiling: [] }] })));
    mount();
    const activity = await screen.findByLabelText("Employee delegation activity");
    expect(activity.textContent).toContain("Conversation only: no tools inherited.");
  });

  it("closes a card that stays mounted and drops its pending read when the read context changes", async () => {
    let release: (value: EmployeeRuntimeDelegationExchange | null) => void = () => undefined;
    const first = vi.fn(() => new Promise<EmployeeRuntimeDelegationExchange | null>((resolve) => { release = resolve; }));
    const second = vi.fn(async () => null);
    const card = (readExchange: typeof first) => <ol><DelegationExchangeCard delegation={delegation} askerName="Workspace Chief" targetName="Research Analyst" readExchange={readExchange} /></ol>;
    const view = render(card(first));
    fireEvent.click(screen.getByRole("button", { name: "Open exchange" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Loading exchange…"), { timeout: 10_000 });
    view.rerender(card(second));
    expect(screen.getByRole("button", { name: "Open exchange" })).toBeTruthy();
    release(exchange);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByLabelText(/^Exchange between/)).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("");
  });
});
