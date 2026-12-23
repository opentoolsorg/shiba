// SSR smoke tests for the T14 visual-consistency sweep: every swept surface
// must render to static markup without a live backend (same pattern as the
// InboxTab/MemoryTab block in inbox-tab.test.ts). Asserts the markup carries
// the content a user lands on — not just that render didn't throw.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ApprovalCard } from "../../frontend/src/components/ApprovalCard";
import { OnboardingModal } from "../../frontend/src/components/OnboardingModal";
import { AgentsView } from "../../frontend/src/components/AgentsView";
import { TaskForm } from "../../web/src/components/TaskForm";
import {
  SessionsSidebar,
  type SessionItem,
} from "../../frontend/src/components/SessionsSidebar";
import { TaskComposer } from "../../frontend/src/components/TaskComposer";
import { createComposerDraft } from "../../frontend/src/state/composer-draft";
import { AppNavRail } from "../../frontend/src/components/AppNavRail";
import { AgentSidebar, DrawerThreads, NavigationDrawer } from "../../frontend/src/components/rail-parts";
import { DiffView } from "../../frontend/src/components/DiffView";
import { NeedsYouView } from "../../frontend/src/components/NeedsYouView";
import { buildNeedsYouItems } from "../../frontend/src/state/needs-you";
import type { AgentPrincipal } from "../../frontend/src/types";

const sessions: SessionItem[] = [
  {
    id: "live",
    title: "Ship the inbox tab",
    repoName: "shiba",
    status: "live",
    updatedAt: 1_000,
    live: true,
  },
  {
    id: "run-1",
    title: "Fix flaky audit test",
    repoName: "shiba",
    status: "completed",
    updatedAt: 2_000,
  },
];

const agents: AgentPrincipal[] = [
  { principal: "ci-bot", scopes: ["emails:read"], created: 1_000, live: true },
];

describe("dashboard components SSR (T14 sweep)", () => {
  it("SessionsSidebar renders session groups and agents without a setup count", () => {
    const html = renderToStaticMarkup(
      React.createElement(SessionsSidebar, {
        sessions,
        agents,
        selectedId: "live",
        onSelect: () => {},
        onNewTask: () => {},
        connectionLabel: "Connected",
        connectionTone: "ok",
      }),
    );
    expect(html).toContain("Waiting on you");
    expect(html).toContain("Running");
    expect(html).toContain("Ship the inbox tab");
    expect(html).toContain("Recent");
    expect(html).toContain("Fix flaky audit test");
    expect(html).toContain('aria-label="Employees"');
    expect(html).toContain("ci-bot");
    expect(html).not.toMatch(/Setup \d+\/\d+/);
  });

  it("SessionsSidebar renders the empty state when there are no sessions", () => {
    const html = renderToStaticMarkup(
      React.createElement(SessionsSidebar, {
        sessions: [],
        agents: [],
        selectedId: null,
        onSelect: () => {},
        onNewTask: () => {},
        connectionLabel: "Connecting",
        connectionTone: "pending",
      }),
    );
    expect(html).toContain("No recent tasks");
  });

  it("OnboardingModal renders optional setup paths with per-step review buttons", () => {
    const html = renderToStaticMarkup(
      React.createElement(OnboardingModal, { isOpen: true, onClose: () => {} }),
    );
    expect(html).toContain("Quick Setup &amp; Onboarding");
    expect(html).toContain("Connect GitHub");
    expect(html).toContain("Connect Sandbox Runner");
    expect(html).toContain("Connect Model Keys");
    expect(html).toContain("Mark as reviewed");
    expect(html).toContain("Choose employees");
    expect(html).toContain("Claude and Codex providers");
    expect(html).toContain("Apps and MCP servers");
    expect(html).not.toContain("Mark as Completed");
    expect(html).toContain("Operator &amp; Self-Hosting Setup");
    expect(html).toContain("Open Mailbox setup");
    expect(html).not.toContain("Mark all done");
    expect(html).not.toContain("All systems configured!");
  });

  it("AgentsView shows a usable, scoped token command and no false connection claim", () => {
    const html = renderToStaticMarkup(React.createElement(AgentsView));
    expect(html).toContain("--agent scout --scopes email:read");
    expect(html).toContain("Use <code>--write</code> to store the token hash");
    expect(html).toContain("Without it, the token cannot authenticate.");
    expect(html).toContain("Never paste tokens into a mailbox or public log.");
    expect(html).toContain("Loading clients");
    expect(html).not.toContain("No clients yet");
    expect(html).not.toContain("Open Inbox setup");
    expect(html).not.toContain("--principal=agent-1");
    expect(html).not.toContain("MCP 1.30.0 Active");
  });

  it("OnboardingModal renders nothing while closed", () => {
    const html = renderToStaticMarkup(
      React.createElement(OnboardingModal, { isOpen: false, onClose: () => {} }),
    );
    expect(html).toBe("");
  });

  it("TaskComposer renders the composer card with repo, branch, harness, and PR fields", () => {
    const html = renderToStaticMarkup(
      React.createElement(TaskComposer, {
        draft: createComposerDraft({
          repoUrl: "github.com/princepal9120/shiba",
          publishPullRequest: true,
        }),
        onDraftChange: () => {},
        task: "Fix the inbox badge",
        busy: false,
        isSubmitting: false,
        clearing: false,
        onTaskChange: () => {},
        onSubmit: () => {},
        onClear: () => {},
      }),
    );
    expect(html).toContain("task-composer");
    expect(html).toContain("princepal9120/shiba");
    expect(html).toContain("Fix the inbox badge");
    expect(html).toContain('aria-label="Thread configuration"');
    expect(html).toContain('aria-label="Add to message"');
    expect(html).not.toContain('aria-label="Voice input"');
    expect(html).toContain("What do you want to get done? Share the goal, context, and output you need.");
    expect(html).toContain('aria-label="Execution workspace"');
    expect(html.indexOf('aria-label="Execution workspace"')).toBeGreaterThan(html.indexOf("</textarea>"));
    expect(html.indexOf('aria-label="Execution workspace"')).toBeGreaterThan(html.indexOf('aria-label="Send task"'));
  });

  it("TaskForm includes Pi in the coding agent picker", () => {
    const html = renderToStaticMarkup(React.createElement(TaskForm));
    expect(html).toContain('<option value="pi">Pi</option>');
  });

  it("ApprovalCard renders the approve/reject gate for a pending tool call", () => {
    const html = renderToStaticMarkup(
      React.createElement(ApprovalCard, {
        approval: {
          messageId: "msg-1",
          toolCallId: "call-1",
          approvalId: "apv-1",
          tool: "send_email",
          input: { to_addr: "alice@example.com" },
        },
        decided: false,
        onDecideApproval: () => {},
        agentName: "ci-bot",
      }),
    );
    expect(html).toContain("Approve");
    expect(html).toContain("Reject");
    expect(html).toContain("send_email");
  });

  it("AppNavRail renders promoted views without the retired Architecture entry", async () => {
    // The drawer has its own files, and a static render does not wait for them.
    await Promise.all([NavigationDrawer.preload(), DrawerThreads.preload(), AgentSidebar.preload()]);
    const html = renderToStaticMarkup(
      React.createElement(AppNavRail, {
        variant: "sheet",
        activeView: "approvals",
        onNavigate: () => {},
        activeSandboxCount: 2,
        pendingApprovalCount: 3,
        onOpenSetup: () => {},
        onOpenShortcuts: () => {},
      })
    );
    // The same short list as the computer menu: conversations are on their own page.
    expect(html).not.toContain("New thread");
    // The drawer lists every area that opens for a person, in menu order.
    const areaLabels = ["Needs you", "Chats", "Work", "Apps", "Employees", "Files", "Skills", "Memory", "Automations", "Settings"];
    // Area buttons are named by their visible label (no aria-label), so the pending count joins the name.
    const areaButton = (label: string, current = false) =>
      new RegExp(`<button type="button"${current ? '(?=[^>]*aria-current="page")' : ""}[^>]*class="shiba-area-heading"[^>]*>(?:<svg(?:(?!</svg>)[\\s\\S])*</svg>)?<span class="[^"]*">${label}</span>`);
    const areaPositions = areaLabels.map((area) => html.search(areaButton(area)));
    for (const [index, position] of areaPositions.entries()) expect(position, areaLabels[index]).toBeGreaterThan(-1);
    expect(areaPositions).toEqual([...areaPositions].sort((a, b) => a - b));
    // Home is for teams, and coding-run pull requests stay routable but are not navigation destinations.
    expect(html).not.toContain("Pull requests");
    expect(html).not.toContain(">Home<");
    expect(html).not.toContain("Architecture");
    // Real badge on Needs you: a hidden visual count plus screen-reader text inside the button.
    expect(html).toMatch(new RegExp(`${areaButton("Needs you", true).source}<span class="shiba-app-rail-badge" aria-hidden="true">3</span><span class="sr-only">, 3 waiting</span></button>`));
    expect(html.match(/, 3 waiting/g)).toHaveLength(1);
  });

  it("DiffView renders diff inspection and run switcher", () => {
    const runs = [
      {
        runId: "run-42",
        sandboxId: "sb-42",
        repoUrl: "https://github.com/shiba/core",
        task: "Refactor router to standalone views",
        baseBranch: "main",
        publishPullRequest: true,
        status: "completed" as const,
        createdAt: Date.now() - 5000,
        updatedAt: Date.now(),
        diff: `diff --git a/routes.ts b/routes.ts
@@ -1,3 +1,4 @@
+import { DiffView } from "./DiffView";`, 
      },
    ];

    const html = renderToStaticMarkup(
      React.createElement(DiffView, {
        runs,
        selectedRunId: "run-42",
      })
    );
    expect(html).toContain("Pull requests");
    expect(html).toContain("run-42");
    expect(html).toContain("Refactor router to standalone views");
    expect(html).toContain("DiffView");
  });

  it("NeedsYouView renders pending approvals, stored DO approvals, and outcomes", () => {
    const html = renderToStaticMarkup(
      React.createElement(NeedsYouView, {
        items: buildNeedsYouItems({
          toolApprovals: [
            {
              messageId: "msg-1",
              toolCallId: "call-1",
              approvalId: "apv-tool",
              tool: "run_sandbox",
              input: { command: "pnpm test" },
            },
          ],
          toolDecisions: {},
          storedApprovals: [
            {
              approvalId: "apv-email",
              kind: "email_send",
              status: "pending",
              repoUrl: "contact@example.com",
              task: "Send outbound email to user",
              createdAt: Date.now() - 1000,
              threadKey: "mail-thread-1",
            },
          ],
          storedDecisions: {},
          tasks: [],
          sources: { requests: [], questions: [], problems: [] },
        }),
        onRefresh: () => {},
        onOpenProblem: () => {},
        onOpenTask: () => {},
        onOpenRun: () => {},
        approvals: {
          decisions: {},
          onDecide: () => {},
          stored: {
            decisions: {},
            conflicts: {},
            receipts: {},
            decide: async () => ({ status: "ignored" as const }),
          },
          decided: [
            {
              approvalId: "apv-done",
              kind: "run",
              status: "approved",
              repoUrl: "https://github.com/shiba/core",
              task: "Run safe migrations",
              createdAt: Date.now() - 10000,
              threadKey: "main",
              execution: { status: "executed", executedAt: Date.now() },
            },
          ],
        },
      })
    );
    expect(html).toContain(">Needs you<");
    expect(html).toContain("2 open");
    expect(html).toContain("Needs approval");
    expect(html).toContain("run_sandbox");
    expect(html).toContain("Email send");
    expect(html).toContain("Decided");
    expect(html).toContain("Executed");
  });
});
