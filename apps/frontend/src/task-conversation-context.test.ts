// @vitest-environment happy-dom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { contextForEmployee, taskBrief, taskConversationContext, taskRequest, taskConversationStillShown, useTaskConversation } from "./task-conversation-context";
import { teamWorkOwnerConversationEmployeeId, type TeamWorkItem } from "./team-work-items";

const task = (over: Partial<TeamWorkItem> = {}): TeamWorkItem => ({
  id: "task_1", workspaceId: "ws_a", roomId: "", roomTitle: "", title: "Draft launch notes",
  assigneeKind: "agent", status: "in-progress", updatedAt: 1, ...over,
});

describe("task brief", () => {
  it("is the title alone for a bare task", () => {
    expect(taskBrief(task())).toBe("Task: Draft launch notes");
  });

  it("lists the objective, done-when, context and blockers in reading order", () => {
    const brief = taskBrief(task({ objective: "Write the notes", doneWhen: ["Reviewed"], context: ["Q4 plan"], waitingOn: ["Legal"] }));
    expect(brief).toBe([
      "Task: Draft launch notes", "", "Write the notes", "", "Done when:", "- Reviewed", "", "Context:", "- Q4 plan", "", "Waiting on:", "- Legal",
    ].join("\n"));
  });

  it("is bounded", () => {
    expect(taskBrief(task({ objective: "x".repeat(9000) })).length).toBeLessThanOrEqual(4000);
  });
});

describe("task request", () => {
  it("asks for the task with its objective and done-when, and nothing else", () => {
    expect(taskRequest(task({ objective: "Write the notes", doneWhen: ["Reviewed"], context: ["Q4 plan"], waitingOn: ["task_2"] })))
      .toBe("Please do this task: Draft launch notes\n\nWrite the notes\n\nDone when:\n- Reviewed");
  });
});

describe("conversation context scope", () => {
  const context = taskConversationContext(task(), "cag-1");
  it("applies only to the same workspace and employee", () => {
    expect(contextForEmployee(context, "ws_a", "cag-1")).toBe(context);
    expect(contextForEmployee(context, "ws_b", "cag-1")).toBeNull();
    expect(contextForEmployee(context, "ws_a", "cag-2")).toBeNull();
    expect(contextForEmployee(null, "ws_a", "cag-1")).toBeNull();
  });
});

describe("owner conversation target", () => {
  const link = { ownerId: "agent:cag-1", employeeId: "cag-1" };
  it("is the authorized employee only while the owner is unchanged", () => {
    expect(teamWorkOwnerConversationEmployeeId(task({ ownerId: "agent:cag-1", ownerConversation: link }))).toBe("cag-1");
    expect(teamWorkOwnerConversationEmployeeId(task({ ownerId: "agent:cag-2", ownerConversation: link }))).toBeNull();
    expect(teamWorkOwnerConversationEmployeeId(task({ ownerId: undefined, ownerConversation: link }))).toBeNull();
    expect(teamWorkOwnerConversationEmployeeId(task({ ownerId: "agent:cag-1" }))).toBeNull();
  });
});

describe("brief lifetime", () => {
  it("is dropped when the employee link closes or the view changes", () => {
    expect(taskConversationStillShown("custom-agents", "found")).toBe(true);
    expect(taskConversationStillShown("custom-agents", "loading")).toBe(true);
    expect(taskConversationStillShown("custom-agents", "none")).toBe(false);
    expect(taskConversationStillShown("work", "found")).toBe(false);
    expect(taskConversationStillShown("threads", "none")).toBe(false);
  });
});

describe("useTaskConversation", () => {
  const brief = taskConversationContext(task(), "cag-1");
  const mount = (view: string, kind: string) =>
    renderHook((props: { view: string; kind: string }) => useTaskConversation(props.view, props.kind), { initialProps: { view, kind } });

  it("keeps a brief opened in the same batch as the employee page", () => {
    const hook = mount("work", "none");
    act(() => {
      hook.result.current.open(brief);
      hook.rerender({ view: "custom-agents", kind: "found" });
    });
    expect(hook.result.current.context).toBe(brief);
  });

  it("drops it when the employee link closes, when the view changes, and on dismiss", () => {
    const hook = mount("custom-agents", "found");
    act(() => hook.result.current.open(brief));
    expect(hook.result.current.context).toBe(brief);
    hook.rerender({ view: "custom-agents", kind: "none" });
    expect(hook.result.current.context).toBeNull();
    act(() => hook.result.current.open(brief));
    hook.rerender({ view: "custom-agents", kind: "found" });
    expect(hook.result.current.context).toBe(brief);
    hook.rerender({ view: "threads", kind: "found" });
    expect(hook.result.current.context).toBeNull();
    hook.rerender({ view: "custom-agents", kind: "found" });
    act(() => hook.result.current.open(brief));
    act(() => hook.result.current.dismiss());
    expect(hook.result.current.context).toBeNull();
  });

  it("does not bring an old brief back when the same employee is opened again", () => {
    const hook = mount("custom-agents", "found");
    act(() => hook.result.current.open(brief));
    hook.rerender({ view: "custom-agents", kind: "none" });
    hook.rerender({ view: "custom-agents", kind: "found" });
    expect(hook.result.current.context).toBeNull();
  });
});
