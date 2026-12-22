// @vitest-environment happy-dom
import type { AgentJob } from "@shiba/shared";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { JobsView } from "./JobsView";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ready: AgentJob = {
  id: "job_aaaaaaaaaaaaaaaaaaaaaaaa", kind: "call_followup", title: "Launch call", status: "ready",
  error: null, createdAt: 1, updatedAt: 1,
  result: {
    kind: "call_followup", recap: "The site launches on March 3.", decisions: [], openQuestions: [],
    promises: [
      { text: "Send the logo files", owner: "Lee", due: "Friday", quote: "I will send the logo files by Friday." },
      { text: "Draft the launch email", owner: null, due: null, quote: null },
    ],
    email: { subject: "Next steps", body: "Hi Lee," },
  },
};

function api(post: () => Response) {
  let listed: AgentJob[] = [];
  const mock = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      const response = post();
      if (response.ok) listed = [ready];
      return response;
    }
    return Response.json({ jobs: listed });
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

function fill() {
  fireEvent.change(screen.getByLabelText("Call title"), { target: { value: "Launch call" } });
  fireEvent.change(screen.getByLabelText("Transcript"), { target: { value: "Lee: I will send the logo files by Friday." } });
  fireEvent.click(screen.getByRole("button", { name: "Write the follow-up" }));
}

describe("JobsView", () => {
  it("starts a call follow-up in the selected workspace and shows the draft with its proof", async () => {
    const fetchMock = api(() => Response.json({ job: ready }, { status: 201 }));
    render(<JobsView workspaceId="ws_team" />);
    fill();
    expect(await screen.findByRole("heading", { name: "Launch call" })).toBeTruthy();
    expect(screen.getByText("I will send the logo files by Friday.")).toBeTruthy();
    const unproven = screen.getByText("Draft the launch email").closest("li")!;
    expect(within(unproven).getByText(/No matching line/)).toBeTruthy();
    expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe("Hi Lee,");
    const headers = fetchMock.mock.calls.find(([, init]) => init?.method === "POST")![1]!.headers;
    expect(headers).toMatchObject({ "X-Shiba-Workspace": "ws_team" });
  });

  it("keeps the pasted call and shows the reason when the job fails", async () => {
    api(() => Response.json({ error: "The AI provider is busy." }, { status: 503 }));
    render(<JobsView workspaceId={null} />);
    fill();
    expect((await screen.findByRole("alert")).textContent).toBe("The AI provider is busy.");
    expect((screen.getByLabelText("Transcript") as HTMLTextAreaElement).value).toContain("logo files");
  });

  it("asks a chosen file and shows the number with its rows, then keeps the file for the next question", async () => {
    const file = { id: "file_a", name: "invoices.csv", mime: "text/csv", scope: "personal", updatedAt: Date.now() };
    const job: AgentJob = {
      id: "job_bbbbbbbbbbbbbbbbbbbbbbbb", kind: "data_question", title: "Who is late?", status: "ready", error: null, createdAt: 1, updatedAt: 1,
      result: {
        kind: "data_question", file: { id: "file_a", name: "invoices.csv", rowCount: 8, uploadedAt: Date.now() }, cannotTell: null, answer: null,
        reading: "Overdue dollar invoices.", filter: "status='Overdue'", query: "SELECT SUM(amount) AS total_owed FROM used", columns: ["total_owed"],
        rows: [[4800.2]], moreRows: false, usedRowCount: 3, usedColumns: ["Client", "Amount"], usedRows: [["Acme", 800]], notes: ["1 row is an exact copy of another row."],
      },
    };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") return Response.json({ job }, { status: 201 });
      if (url.startsWith("/api/files")) return Response.json({ files: url.includes("personal") ? [file, { ...file, id: "file_b", name: "notes.md", mime: "text/markdown" }] : [] });
      return Response.json({ jobs: [] });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<JobsView workspaceId={null} />);
    fireEvent.click(screen.getByRole("tab", { name: "Ask a file" }));
    expect(await screen.findByRole("option", { name: /invoices.csv/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /notes.md/ })).toBeNull();
    fireEvent.change(screen.getByLabelText("File"), { target: { value: "file_a" } });
    fireEvent.change(screen.getByLabelText("Question"), { target: { value: "Who is late?" } });
    fireEvent.click(screen.getByRole("button", { name: "Get the answer" }));

    expect(await screen.findByText(/here are the numbers alone/)).toBeTruthy();
    expect(within(screen.getByRole("table", { name: "Result" })).getByText("4,800.2")).toBeTruthy();
    expect(within(screen.getByRole("table", { name: "Rows used" })).getByText("Acme")).toBeTruthy();
    expect(screen.getByText(/It uses 3 of 8 rows/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ask this file again" }));
    await screen.findByRole("option", { name: /invoices.csv/ });
    expect((screen.getByLabelText("File") as HTMLSelectElement).value).toBe("file_a");
  });

  it("writes a piece from a brief, shows the lines to check and saves the edited text as a note", async () => {
    const job: AgentJob = {
      id: "job_cccccccccccccccccccccccc", kind: "content_draft", title: "New site for Acme", status: "ready", error: null, createdAt: 1, updatedAt: 1,
      result: { kind: "content_draft", format: "article", title: "A calm move", body: "Orders rose 12%.", toCheck: ["Orders rose 12%."] },
    };
    const posts: [string, unknown][] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method !== "POST") return Response.json({ jobs: [] });
      posts.push([url, JSON.parse(String(init.body))]);
      return Response.json(url.startsWith("/api/notes") ? { note: {} } : { job }, { status: 201 });
    }));
    render(<JobsView workspaceId={null} />);
    fireEvent.click(screen.getByRole("tab", { name: "Content" }));
    fireEvent.change(screen.getByLabelText("What to write"), { target: { value: "article" } });
    fireEvent.change(screen.getByLabelText("Brief"), { target: { value: "New site for Acme" } });
    fireEvent.click(screen.getByRole("button", { name: "Write the draft" }));

    expect(within((await screen.findByRole("heading", { name: "Check these lines" })).closest("section")!).getByText("Orders rose 12%.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "Orders rose 9%." } });
    fireEvent.click(screen.getByRole("button", { name: "Save as a note" }));
    expect(await screen.findByRole("button", { name: "Saved in Notes" })).toBeTruthy();
    expect(posts).toEqual([
      ["/api/jobs/content-draft", { format: "article", brief: "New site for Acme", examples: "" }],
      ["/api/notes?scope=personal", { title: "A calm move", markdown: "Orders rose 9%." }],
    ]);
  });

  it("compares two periods of an ad export and tidies campaign links", async () => {
    const now = { spend: 176.4, impressions: null, clicks: 420, results: 7, revenue: null };
    const before = { spend: 105.7, impressions: null, clicks: 420, results: 0, revenue: 90 };
    const job: AgentJob = {
      id: "job_dddddddddddddddddddddddd", kind: "ad_report", title: "ads.csv, last 14 days", status: "ready", error: null, createdAt: 1, updatedAt: 1,
      result: {
        kind: "ad_report", file: { id: "file_a", name: "ads.csv", rowCount: 28, uploadedAt: 1 }, currency: "USD",
        period: { from: "2026-12-08", to: "2026-12-14" }, previous: { from: "2026-12-01", to: "2026-12-07" },
        total: { now, before }, campaigns: [{ name: "Brand", now, before }], summary: "Spend rose.", notes: [],
      },
    };
    const posts: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") posts.push(JSON.parse(String(init.body)));
      if (init?.method === "POST") return Response.json({ job }, { status: 201 });
      return Response.json(url.startsWith("/api/files") ? { files: url.includes("personal") ? [{ id: "file_a", name: "ads.csv", mime: "text/csv", scope: "personal", updatedAt: 1 }] : [] } : { jobs: [] });
    }));
    render(<JobsView workspaceId={null} />);
    fireEvent.click(screen.getByRole("tab", { name: "Ads" }));
    fireEvent.change(screen.getByLabelText("Links, one on each line"), { target: { value: "https://shop.test/?utm_source=Google" } });
    expect(screen.getByText("Add utm_medium, utm_campaign.")).toBeTruthy();
    await screen.findByRole("option", { name: /ads.csv/ });
    fireEvent.change(screen.getByLabelText("File"), { target: { value: "file_a" } });
    fireEvent.change(screen.getByLabelText("Compare"), { target: { value: "14" } });
    fireEvent.click(screen.getByRole("button", { name: "Make the report" }));

    const table = within(await screen.findByRole("table", { name: "All campaigns" }));
    expect(table.getByRole("row", { name: "Spend (USD) 176.4 105.7 +66.89%" })).toBeTruthy();
    expect(table.getByRole("row", { name: "Clicks 420 420 No change" })).toBeTruthy();
    expect(table.getByRole("row", { name: "Results 7 0 New" })).toBeTruthy();
    expect(table.queryByText("Impressions")).toBeNull();
    // The earlier period had a value, so the row stays.
    expect(table.getByRole("row", { name: "Sales from ads (USD) Not available 90" })).toBeTruthy();
    expect(posts).toEqual([{ fileId: "file_a", days: 14 }]);
  });

  it("cannot ask the old file while a new one uploads", async () => {
    const file = { id: "file_a", name: "old.csv", mime: "text/csv", scope: "personal", updatedAt: 1 };
    let finish = (_: Response) => {};
    vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
      if (init?.method === "POST" || init?.method === "PUT") return new Promise<Response>((resolve) => { finish = resolve; });
      return Promise.resolve(Response.json(url.startsWith("/api/files") ? { files: url.includes("personal") ? [file] : [] } : { jobs: [] }));
    }));
    render(<JobsView workspaceId={null} />);
    fireEvent.click(screen.getByRole("tab", { name: "Ask a file" }));
    await screen.findByRole("option", { name: /old.csv/ });
    fireEvent.change(screen.getByLabelText("File"), { target: { value: "file_a" } });
    fireEvent.change(screen.getByLabelText("Question"), { target: { value: "How much?" } });
    const ask = screen.getByRole("button", { name: "Get the answer" }) as HTMLButtonElement;
    expect(ask.disabled).toBe(false);
    fireEvent.change(screen.getByLabelText("CSV file"), { target: { files: [new File(["a\n1"], "new.csv", { type: "text/csv" })] } });
    expect(ask.disabled).toBe(true);
    finish(Response.json({ error: "The upload failed." }, { status: 500 }));
    await screen.findByRole("alert");
    expect(ask.disabled).toBe(false);
  });
});
