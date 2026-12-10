import { describe, expect, it } from "vitest";
import { contextForEmployee, taskBrief, taskConversationContext, taskConversationStillShown } from "./task-conversation-context";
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
