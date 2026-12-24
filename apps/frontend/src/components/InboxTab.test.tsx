// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { InboxTab } from "./InboxTab";
import type { InboxDraft, InboxEmail } from "../types";

const json = (value: unknown) => Response.json(value);

const mockEmails: InboxEmail[] = [
  {
    id: "em_1",
    thread_id: "th_1",
    mailbox: "ops@shiba.local",
    direction: "inbound",
    from_addr: "alice@external.test",
    to_addr: "ops@shiba.local",
    subject: "Urgent deployment query",
    body_text: "Please confirm when the next build lands.",
    status: "unread",
    created_at: Date.now() - 60_000,
  },
  {
    id: "em_2",
    thread_id: "th_2",
    mailbox: "ops@shiba.local",
    direction: "outbound",
    from_addr: "ops@shiba.local",
    to_addr: "bob@external.test",
    subject: "Release notes v1.0",
    body_text: "All systems verified.",
    status: "sent",
    created_at: Date.now() - 120_000,
  },
];

const mockDrafts: InboxDraft[] = [
  {
    id: "dr_1",
    mailbox: "ops@shiba.local",
    thread_id: null,
    in_reply_to_email_id: null,
    to_addr: "lead@external.test",
    subject: "Proposed hotfix",
    body_text: "Ready for review before send.",
    status: "draft",
    created_at: Date.now() - 30_000,
    updated_at: Date.now() - 30_000,
  },
  {
    id: "dr_2",
    mailbox: "ops@shiba.local",
    thread_id: null,
    in_reply_to_email_id: null,
    to_addr: "security@external.test",
    subject: "Audit response",
    body_text: "Approval pending.",
    status: "queued",
    created_at: Date.now() - 10_000,
    updated_at: Date.now() - 10_000,
  },
];

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => json({ mailboxes: [], emails: [], drafts: [] })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("InboxTab", () => {
  it("renders breadcrumb row with scope and active folder in header", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/mailboxes") return json({ mailboxes: [] });
      if (path === "/api/approvals") return json({ approvals: [] });
      if (path.startsWith("/api/emails")) return json({ emails: mockEmails });
      if (path.startsWith("/api/drafts")) return json({ drafts: mockDrafts });
      return json({});
    });
    vi.stubGlobal("fetch", fetcher);

    render(<InboxTab scope="personal" activeFolder="inbox" />);

    expect(screen.getByText("Personal")).toBeDefined();
    expect(screen.getByText("Mailbox")).toBeDefined();
    expect(screen.getByText("Inbox", { selector: "[aria-current=\"page\"]" })).toBeDefined();

    await waitFor(() => {
      expect(screen.getByText("Urgent deployment query")).toBeDefined();
    });
  });

  it("filters emails by controlled activeFolder prop", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/mailboxes") return json({ mailboxes: [] });
      if (path === "/api/approvals") return json({ approvals: [] });
      if (path.startsWith("/api/emails")) return json({ emails: mockEmails });
      if (path.startsWith("/api/drafts")) return json({ drafts: mockDrafts });
      return json({});
    });
    vi.stubGlobal("fetch", fetcher);

    const { rerender } = render(<InboxTab scope="workspace" activeFolder="sent" />);

    await waitFor(() => {
      expect(screen.getByText("Release notes v1.0")).toBeDefined();
    });
    expect(screen.queryByText("Urgent deployment query")).toBeNull();

    // Rerender with drafts folder
    rerender(<InboxTab scope="workspace" activeFolder="drafts" />);
    await waitFor(() => {
      expect(screen.getByText("Proposed hotfix")).toBeDefined();
    });
  });

  it("selects thread and opens details reader", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/mailboxes") return json({ mailboxes: [] });
      if (path === "/api/approvals") return json({ approvals: [] });
      if (path.startsWith("/api/emails/em_1")) {
        return json({ mailbox: "ops@shiba.local", email: mockEmails[0], attachments: [] });
      }
      if (path.startsWith("/api/emails")) return json({ emails: mockEmails });
      if (path.startsWith("/api/drafts")) return json({ drafts: mockDrafts });
      return json({});
    });
    vi.stubGlobal("fetch", fetcher);

    render(<InboxTab activeFolder="inbox" />);

    const item = await screen.findByText("Urgent deployment query");
    fireEvent.click(item);

    expect(await screen.findByText("Please confirm when the next build lands.")).toBeDefined();
    expect(screen.getAllByText("alice@external.test").length).toBeGreaterThanOrEqual(1);
  });

  it("handles approval-gated send action for drafts", async () => {
    let sendCalled = false;
    const onOpenApprovals = vi.fn();

    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path === "/api/drafts/dr_1/send" && init?.method === "POST") {
        sendCalled = true;
        return json({ status: "queued", email_id: "em_sent_1" });
      }
      if (path === "/api/mailboxes") return json({ mailboxes: [] });
      if (path === "/api/approvals") return json({ approvals: [] });
      if (path.startsWith("/api/emails")) return json({ emails: [] });
      if (path.startsWith("/api/drafts")) return json({ drafts: mockDrafts });
      return json({});
    });
    vi.stubGlobal("fetch", fetcher);

    render(<InboxTab activeFolder="drafts" onOpenApprovals={onOpenApprovals} />);

    const sendBtn = await screen.findByRole("button", { name: /Send for approval/i });
    fireEvent.click(sendBtn);

    await waitFor(() => {
      expect(sendCalled).toBe(true);
    });
  });


  it("edits a draft before queueing it for approval", async () => {
    let patchBody: Record<string, unknown> | null = null;
    const updated = { ...mockDrafts[0]!, subject: "Edited hotfix", body_text: "Edited before approval.", updated_at: Date.now() };
    const { mailbox: _omittedMailbox, ...draftResponse } = updated;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path === "/api/drafts/dr_1" && init?.method === "PATCH") {
        patchBody = JSON.parse(String(init.body));
        return json({ draft: draftResponse });
      }
      if (path === "/api/mailboxes") return json({ mailboxes: [] });
      if (path === "/api/approvals") return json({ approvals: [] });
      if (path.startsWith("/api/emails")) return json({ emails: [] });
      if (path.startsWith("/api/drafts")) return json({ drafts: mockDrafts });
      return json({});
    }));
    render(<InboxTab activeFolder="drafts" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit before send" }));
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "owner@external.test" } });
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Edited hotfix" } });
    fireEvent.change(screen.getByLabelText("Body"), { target: { value: "Edited before approval." } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(await screen.findByText("Edited hotfix")).toBeDefined();
    expect(patchBody).toEqual({ to_addr: "owner@external.test", subject: "Edited hotfix", body_text: "Edited before approval." });
    expect(screen.getByText("via ops@shiba.local")).toBeDefined();
    expect(screen.getByRole("button", { name: /Send for approval/i })).toBeDefined();
  });

  it("shows empty state when no items exist in folder", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/mailboxes") return json({ mailboxes: [] });
      if (path === "/api/approvals") return json({ approvals: [] });
      if (path.startsWith("/api/emails")) return json({ emails: [] });
      if (path.startsWith("/api/drafts")) return json({ drafts: [] });
      return json({});
    });
    vi.stubGlobal("fetch", fetcher);

    render(<InboxTab activeFolder="inbox" />);

    await waitFor(() => {
      expect(screen.getByText(/No mail/i)).toBeDefined();
    });
  });

  it("tells the user to send a test message from another address in mailbox setup", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/mailboxes") return json({ mailboxes: [] });
      if (path.startsWith("/api/emails")) return json({ emails: [] });
      if (path.startsWith("/api/drafts")) return json({ drafts: [] });
      return json({});
    }));
    render(<InboxTab activeFolder="inbox" />);
    fireEvent.click(screen.getByRole("button", { name: "Mailbox settings" }));
    const setup = await screen.findByRole("region", { name: "Agent Mailbox Configuration" });
    expect(setup.textContent).toContain("send a test message from another address");
  });

  describe("when an answer comes late", () => {
    const second = { ...mockEmails[0]!, id: "em_9", mailbox: "hr@shiba.local", subject: "Interview on Monday" };

    it("shows the mail of the chosen mailbox only", async () => {
      let answerFirst = (_response: Response) => {};
      vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
        const path = String(input);
        if (path.startsWith("/api/emails?mailbox=ops")) return new Promise<Response>((resolve) => { answerFirst = resolve; });
        return Promise.resolve(json({ mailboxes: [], drafts: [], emails: [second] }));
      }));
      const onCountsChange = vi.fn();
      const view = (mailbox: string) => <InboxTab activeFolder="inbox" mailboxFilter={mailbox} onSelectMailbox={() => {}} onCountsChange={onCountsChange} />;
      const { rerender } = render(view("ops@shiba.local"));
      rerender(view("hr@shiba.local"));
      expect(await screen.findByText("Interview on Monday")).toBeTruthy();
      await act(async () => answerFirst(json({ emails: mockEmails })));
      expect(screen.getByText("Interview on Monday")).toBeTruthy();
      expect(screen.queryByText("Urgent deployment query")).toBeNull();
      expect(onCountsChange).toHaveBeenCalledOnce();
    });

    it("keeps a reply that the person types while another reply saves", async () => {
      let saved = (_response: Response) => {};
      vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        if (init?.method === "POST" && path === "/api/drafts") return new Promise<Response>((resolve) => { saved = resolve; });
        const email = [mockEmails[0]!, second].find((item) => path === `/api/emails/${item.id}`);
        if (email) return Promise.resolve(json({ mailbox: email.mailbox, email, attachments: [] }));
        return Promise.resolve(json({ mailboxes: [], drafts: [], emails: [mockEmails[0], second] }));
      }));
      render(<InboxTab activeFolder="inbox" />);
      const reply = async (subject: string, text: string) => {
        fireEvent.click(await screen.findByText(subject));
        fireEvent.click(await screen.findByRole("button", { name: "Draft reply" }));
        fireEvent.change(screen.getByLabelText("Reply message body"), { target: { value: text } });
      };
      await reply("Urgent deployment query", "It lands today.");
      fireEvent.click(screen.getByRole("button", { name: "Save Draft" }));
      await reply("Interview on Monday", "Monday works.");
      await act(async () => saved(json({ draft: mockDrafts[0] })));
      expect(screen.getByLabelText<HTMLTextAreaElement>("Reply message body").value).toBe("Monday works.");
    });
  });
});
