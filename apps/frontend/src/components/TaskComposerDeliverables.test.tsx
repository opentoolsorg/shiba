// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { createComposerDraft } from "../state/composer-draft";
import { TaskComposer } from "./TaskComposer";

afterEach(cleanup);

it("shows the chosen bot's required output contract before submission and updates when switching bots", () => {
  const props = {
    task: "Plan the launch", busy: false, isSubmitting: false, clearing: false,
    onDraftChange: vi.fn(), onTaskChange: vi.fn(), onSubmit: vi.fn(), onClear: vi.fn(),
    customAgents: [
      { id: "marketing", name: "Marketing bot", slug: "marketing", expectedDeliverables: ["marketing/brief.md", "marketing/campaign.md", "marketing/claims.json"] },
      { id: "research", name: "Research bot", slug: "research", expectedDeliverables: ["research/report.md"] },
    ],
  };
  const draft = createComposerDraft({ repoUrl: "https://github.com/example/work", harness: "claude-code" });
  const { rerender } = render(<TaskComposer {...props} draft={{ ...draft, customAgentId: "marketing" }} />);
  const outputs = screen.getByRole("list", { name: "Required deliverables" });
  expect(within(outputs).getByText("marketing/brief.md")).toBeTruthy();
  expect(within(outputs).getByText("marketing/campaign.md")).toBeTruthy();
  expect(screen.getByRole("textbox", { name: "Task description" }).getAttribute("placeholder")).toBe("Describe the outcome and facts this employee should use");
  expect(props.onSubmit).not.toHaveBeenCalled();

  rerender(<TaskComposer {...props} draft={{ ...draft, customAgentId: "research" }} />);
  expect(screen.queryByText("marketing/brief.md")).toBeNull();
  expect(within(screen.getByRole("list", { name: "Required deliverables" })).getByText("research/report.md")).toBeTruthy();

  rerender(<TaskComposer {...props} draft={draft} />);
  expect(screen.queryByRole("list", { name: "Required deliverables" })).toBeNull();
  expect(screen.getByRole("textbox", { name: "Task description" }).getAttribute("placeholder")).toBe("What do you want to get done? Share the goal, context, and output you need.");
});
