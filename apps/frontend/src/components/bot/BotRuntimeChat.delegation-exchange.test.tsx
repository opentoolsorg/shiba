// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EmployeeRuntimeDelegation, EmployeeRuntimeDelegationExchange } from "@shiba/shared";
import { BotRuntimeChat } from "./BotRuntimeChat";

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

  it("reports a failed read and lets the person try again", async () => {
    let attempts = 0;
    stubFetch(() => (++attempts === 1 ? Response.json({ error: "boom" }, { status: 500 }) : Response.json(exchange)));
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Open exchange" }));
    expect((await screen.findByRole("alert")).textContent).toContain("couldn't be loaded");
    fireEvent.click(screen.getByRole("button", { name: "Close exchange" }));
    fireEvent.click(screen.getByRole("button", { name: "Open exchange" }));
    expect(await screen.findByText("Research Analyst answered")).toBeTruthy();
  });

  it("names a delegation with no inherited tools as conversation only", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ conversationId: "thread-1", messages: [], memories: [], executions: [], delegations: [{ ...delegation, permissionCeiling: [] }] })));
    mount();
    const activity = await screen.findByLabelText("Employee delegation activity");
    expect(activity.textContent).toContain("Conversation only: no tools inherited.");
  });
});
