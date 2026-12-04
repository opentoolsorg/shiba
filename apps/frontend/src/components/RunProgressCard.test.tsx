// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { RunProgressCard } from "./RunProgressCard";
import type { RetainedRun } from "../types";
import { normalizeRunStatus } from "../types";

afterEach(cleanup);

const baseRun = (overrides: Partial<RetainedRun>): RetainedRun =>
  ({
    runId: "run-abc",
    sandboxId: "sb",
    repoUrl: "https://github.com/o/r",
    task: "Fix tests",
    baseBranch: "main",
    publishPullRequest: false,
    generation: 1,
    status: "running",
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
  }) as RetainedRun;

describe("RunProgressCard", () => {
  it("fails unknown run statuses closed instead of displaying a false success", () => {
    expect(normalizeRunStatus("mystery-success")).toBe("unknown");
    expect(normalizeRunStatus("completed")).toBe("completed");
  });
  it("shows the profile revision actually retained by a run", () => {
    render(<RunProgressCard run={baseRun({ customAgentId: "cag-a", customAgentVersion: 2 })} />);
    expect(screen.getByTestId("run-agent-version").textContent).toBe("Employee profile v2");
  });
  it("returns null without a run", () => {
    const { container } = render(<RunProgressCard run={undefined} />);
    expect(container.firstChild).toBeNull();
  });

  it("shows in-flight guidance for running status", () => {
    render(<RunProgressCard run={baseRun({ status: "running" })} />);
    expect(screen.getByTestId("run-progress").getAttribute("data-run-status")).toBe("running");
    expect(screen.getByText(/Sandbox run in progress/i)).toBeTruthy();
  });

  it("only renders a Computer panel for records that opted in", () => {
    const { rerender } = render(<RunProgressCard run={baseRun({ status: "completed" })} />);
    expect(screen.queryByRole("region", { name: "Computer" })).toBeNull();
    rerender(<RunProgressCard run={baseRun({ status: "completed", computer: true })} />);
    expect(screen.getByRole("region", { name: "Computer" })).toBeTruthy();
    expect(screen.getByText("This cloud computer is closed.")).toBeTruthy();
  });

  it("offers cancellation only while the real run is in flight", () => {
    const onCancel = vi.fn();
    const { rerender } = render(
      <RunProgressCard run={baseRun({ status: "running" })} onCancel={onCancel} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel run run-abc" }));
    expect(onCancel).toHaveBeenCalledWith("run-abc");

    rerender(<RunProgressCard run={baseRun({ status: "completed" })} onCancel={onCancel} />);
    expect(screen.queryByRole("button", { name: "Cancel run run-abc" })).toBeNull();
  });

  it("makes a pending cancellation visible and prevents repeated requests", () => {
    const onCancel = vi.fn();
    render(
      <RunProgressCard run={baseRun({ status: "pending" })} onCancel={onCancel} cancelling />,
    );
    const button = screen.getByRole("button", { name: "Cancel run run-abc" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.textContent).toContain("Requesting");
  });

  it("links pullUrl when present", () => {
    render(
      <RunProgressCard
        run={baseRun({
          status: "completed",
          pullUrl: "https://github.com/o/r/pull/3",
        })}
      />,
    );
    expect(screen.getByTestId("run-pull-link").getAttribute("href")).toBe("https://github.com/o/r/pull/3");
  });

  it("offers the completed ZIP capability and preserves its expiry", () => {
    render(<RunProgressCard run={baseRun({ status: "completed", artifactBundle: {
      path: "artifacts.zip", mediaType: "application/zip", bytes: 22, sha256: "a".repeat(64), fileCount: 0,
      downloadUrl: "https://shiba.example/api/artifacts/download?token=scoped", expiresAt: Date.now() + 60_000,
    } })} />);
    expect(screen.getByRole("link", { name: "Download artifacts ZIP" }).getAttribute("href"))
      .toBe("https://shiba.example/api/artifacts/download?token=scoped");
    expect(screen.getByText("0 files. Links expire after seven days.")).toBeTruthy();
  });

  it.each([
    { downloadUrl: "https://shiba.example/api/artifacts/download?token=expired", expiresAt: 1 },
    { downloadUrl: "javascript:alert(1)", expiresAt: Date.now() + 60_000 },
  ])("withholds unavailable or unsafe artifact links %j", (link) => {
    render(<RunProgressCard run={baseRun({ status: "completed", artifactBundle: {
      path: "artifacts.zip", mediaType: "application/zip", bytes: 22, sha256: "a".repeat(64), fileCount: 0, ...link,
    } })} />);
    expect(screen.queryByRole("link", { name: "Download artifacts ZIP" })).toBeNull();
    expect(screen.getByText("The artifact download link has expired or is unavailable.")).toBeTruthy();
  });

  it("shows saved artifact-workspace outputs through the existing verified download surface", () => {
    render(<RunProgressCard run={{
      runId: "artifact-run",
      status: "completed",
      task: "Draft a grounded brief",
      publishPullRequest: false,
      expectedDeliverables: ["deliverables/brief.md"],
      deliverables: [{
        path: "deliverables/brief.md",
        mediaType: "text/markdown",
        bytes: 88,
        sha256: "a".repeat(64),
      }],
    }} />);
    expect(screen.getByRole("heading", { name: "Deliverables" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Download deliverables/brief.md" }).getAttribute("href"))
      .toBe("/api/runs/artifact-run/deliverables/0");
    expect(screen.getByText(/Review their content before using or publishing it/)).toBeTruthy();
  });

  it("shows the frozen destination only when the run carries one", () => {
    const { rerender } = render(<RunProgressCard run={baseRun({ status: "running" })} />);
    expect(screen.queryByTestId("run-destination")).toBeNull();
    rerender(<RunProgressCard run={baseRun({ status: "running", executionTarget: { kind: "repository", repoUrl: "https://github.com/o/r", baseBranch: "main" } })} />);
    expect(screen.getByTestId("run-destination").textContent).toBe("Destination: https://github.com/o/r · main");
  });

  it("reports publication awaiting review only for a pending publish approval of this completed run", () => {
    const onReviewPublication = vi.fn();
    const publish = { kind: "pr_publish", status: "pending", approvalId: "pr-publish:run-abc", threadKey: "t", repoUrl: "https://github.com/o/r", task: "Publish", createdAt: 1 } as never;
    const done = baseRun({ status: "completed", publishPullRequest: true });
    const { rerender } = render(<RunProgressCard run={done} publicationApprovals={[]} onReviewPublication={onReviewPublication} />);
    expect(screen.queryByTestId("run-publication")).toBeNull();
    rerender(<RunProgressCard run={done} publicationApprovals={[{ ...(publish as object), approvalId: "pr-publish:other" } as never]} onReviewPublication={onReviewPublication} />);
    expect(screen.queryByTestId("run-publication")).toBeNull();
    rerender(<RunProgressCard run={done} publicationApprovals={[publish]} onReviewPublication={onReviewPublication} />);
    expect(screen.getByText("Publication: awaiting review")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Review publication" }));
    expect(onReviewPublication).toHaveBeenCalledWith("pr-publish:run-abc");
    rerender(<RunProgressCard run={{ ...done, status: "running" }} publicationApprovals={[publish]} />);
    expect(screen.queryByTestId("run-publication")).toBeNull();
  });

  it("renders the stage rail from recorded run data only", () => {
    const { rerender } = render(<RunProgressCard run={baseRun({ status: "running" })} />);
    const items = () => within(screen.getByRole("list", { name: "Request progress" })).getAllByRole("listitem").map((item) => item.textContent);
    expect(items()).toEqual(["RequestRecorded", "→ApprovalNot recorded", "→ExecutionRunning", "→EvidenceAfter execution"]);
    const approval = { approvalId: "a", decidedBy: "me", decidedAt: 1, inputHash: "h" };
    rerender(<RunProgressCard run={baseRun({ status: "completed", approval })} />);
    expect(items()).toEqual(["RequestRecorded", "→ApprovalApproved", "→ExecutionCompleted", "→EvidenceReady to review"]);
    rerender(<RunProgressCard run={baseRun({ status: "cancelled", approval })} />);
    expect(items()).toEqual(["RequestRecorded", "→ApprovalApproved", "→ExecutionCancelled", "→EvidenceAfter execution"]);
    rerender(<RunProgressCard run={baseRun({ status: "error", approval, error: "boom" })} />);
    expect(items()[2]).toBe("→ExecutionError");
  });
});
