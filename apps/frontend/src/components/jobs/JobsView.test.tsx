// @vitest-environment happy-dom
import type { AgentJob } from "@shiba/shared";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { queueLibraryTarget } from "../knowledge/library-open-intent";
import { TeamSetupProvider } from "../NextSetupStep";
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

const noKey = { configured: false, provider: null, model: null, backgroundModel: null, dailyReplyLimit: 300, repliesToday: 0, keys: [] };
const spent = { ...noKey, configured: true, provider: "anthropic", model: "claude-sonnet-5-6", repliesToday: 300 };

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

  it("tells a clinic what must not be pasted", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url.endsWith("/start") ? { start: { business: { type: "health-practices" } } } : { jobs: [] })));
    render(<JobsView workspaceId="ws_team" />);
    expect((await screen.findByRole("note")).textContent).toMatch(/^Do not paste names, health details/);
  });

  it("asks for the AI key before a person starts a job, and fills in an example", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.endsWith("/settings")
      ? Response.json({ settings: noKey })
      : Response.json({ jobs: [] })));
    const onOpenAiSettings = vi.fn();
    render(<JobsView workspaceId="ws_team" onOpenAiSettings={onOpenAiSettings} />);
    expect(await screen.findByText("Connect an AI key to start a job.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Connect an AI key" }));
    expect(onOpenAiSettings).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Use an example" }));
    expect((screen.getByLabelText("Call title") as HTMLInputElement).value).toContain("Example");
    const write = screen.getByRole("button", { name: "Write the follow-up" }) as HTMLButtonElement;
    expect(write.disabled).toBe(true);
    expect(document.getElementById(write.getAttribute("aria-describedby")!)?.textContent).toBe("This job needs an AI key.");
    expect(screen.queryByRole("button", { name: "Use an example" })).toBeNull();
  });

  it.each([
    ["has no AI key", noKey, true],
    // Only chat replies count for the limit.
    ["used its replies of the day", spent, false],
  ])("holds the jobs that need AI, and no other, when the company %s", async (_name, settings, held) => {
    const file = { id: "file_a", name: "export.csv", mime: "text/csv", scope: "personal", updatedAt: 1 };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url.endsWith("/settings") ? { settings }
      : url.startsWith("/api/files") ? { files: url.includes("personal") ? [file] : [] } : { jobs: [] })));
    render(<JobsView workspaceId="ws_team" />);
    await waitFor(() => expect(screen.getByTestId("composer-model-notice").textContent).not.toBe(""));
    const start = async (tab: string, button: string) => {
      fireEvent.click(screen.getByRole("tab", { name: tab }));
      for (const input of await screen.findAllByRole("textbox")) fireEvent.change(input, { target: { value: "https://example.com" } });
      if (screen.queryByLabelText("File")) {
        await screen.findByRole("option", { name: /export.csv/ });
        fireEvent.change(screen.getByLabelText("File"), { target: { value: "file_a" } });
      }
      return (screen.getByRole("button", { name: button }) as HTMLButtonElement).disabled;
    };
    expect(await start("Call follow-up", "Write the follow-up")).toBe(held);
    expect(await start("Ask a file", "Get the answer")).toBe(held);
    expect(await start("Content", "Write the draft")).toBe(held);
    expect(await start("Ads", "Make the report")).toBe(held);
    expect(await start("Meeting prep", "Write the brief")).toBe(held);
    expect(await start("SEO", "Write the brief")).toBe(held);
    // It reads the file by itself, with no AI.
    expect((screen.getByRole("button", { name: "Find the pages" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it.each([["an owner or admin", "bad_key", true, 1], ["an owner or admin", "no_credit", true, 1], ["an owner or admin", undefined, true, 0], ["a member", "bad_key", false, 0]] as const)("leads %s to the AI settings after a job failed with %s", async (_name, code, manages, buttons) => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => init?.method === "POST"
      ? Response.json({ error: "The AI account is out of credit.", code }, { status: 409 })
      : Response.json(url.endsWith("/settings") ? { settings: { ...spent, repliesToday: 0 } } : { jobs: [] })));
    const onOpenAiSettings = vi.fn();
    render(<TeamSetupProvider value={manages ? { workspaceId: "ws_team", actorId: "ana@example.com", onOpenHome: vi.fn() } : null}><JobsView workspaceId="ws_team" onOpenAiSettings={onOpenAiSettings} /></TeamSetupProvider>);
    fill();
    expect((await screen.findByRole("alert")).textContent).toBe("The AI account is out of credit.");
    const open = screen.queryAllByRole("button", { name: "Open AI settings" });
    expect(open).toHaveLength(buttons);
    for (const button of open) fireEvent.click(button);
    expect(onOpenAiSettings).toHaveBeenCalledTimes(buttons);
  });

  it.each([["ready", 1], ["running", 0]] as const)("shows the next step of the setup only under a finished result (%s)", async (status, lines) => {
    const job = status === "ready" ? ready : { ...ready, status, result: null };
    const start = { aiReady: true, firstResult: true, appConnected: false, hasEmployee: false, employeeAnswered: false, invited: false, managers: [], guidance: { instructions: false, voice: false }, starterEmployees: {} };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url.endsWith("/start") ? { start } : url.endsWith("/settings") ? { settings: spent } : url.endsWith(job.id) ? { job } : { jobs: [job] })));
    render(<TeamSetupProvider value={{ workspaceId: "ws_team", actorId: "ana@example.com", onOpenHome: vi.fn() }}><JobsView workspaceId="ws_team" /></TeamSetupProvider>);
    fireEvent.click(await screen.findByRole("button", { name: /^Launch call/ }));
    await screen.findByRole("heading", { name: "Launch call" });
    await waitFor(() => expect(screen.queryAllByText("Next step: Connect one app")).toHaveLength(lines));
  });

  it("uploads an example file for a person who has none, and chooses it", async () => {
    const file = { id: "file_x", name: "example-invoices.csv", mime: "text/csv", scope: "personal", updatedAt: Date.now() };
    let saved = false;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith("/api/files/uploads")) {
        if (url.includes("partNumber")) return Response.json({ part: { partNumber: 1, etag: "etag" } });
        if (JSON.parse(String(init!.body)).action === "begin") return Response.json({ session: { sessionId: "up_1", partSize: 1_000_000 } });
        saved = true;
        return Response.json({ file });
      }
      if (url.startsWith("/api/files")) return Response.json({ files: saved && url.includes("personal") ? [file] : [] });
      return Response.json({ jobs: [] });
    }));
    render(<JobsView workspaceId={null} initialKind="data_question" />);
    fireEvent.click(await screen.findByRole("button", { name: "Use an example file" }));
    await waitFor(() => expect((screen.getByLabelText("File") as HTMLSelectElement).value).toBe("file_x"));
    expect((screen.getByLabelText("Question") as HTMLTextAreaElement).value).toBe("Who is late, and how much do they owe?");
    expect(screen.queryByRole("button", { name: "Use an example file" })).toBeNull();
  });

  it("opens the result that a person chose in the Library", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url.endsWith(ready.id) ? { job: ready } : { jobs: [ready] })));
    queueLibraryTarget({ view: "jobs", id: ready.id });
    render(<JobsView workspaceId={null} />);
    expect(await screen.findByRole("heading", { name: "Launch call" })).toBeTruthy();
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

  it("takes a page that lost clicks to a brief, and shows the brief with its sources", async () => {
    const job = (id: string, rest: Pick<AgentJob, "kind" | "title" | "result">): AgentJob => ({ id: `job_${id.repeat(24)}`, status: "ready", error: null, createdAt: 1, updatedAt: 1, ...rest });
    const lost = job("e", {
      kind: "seo_refresh", title: "Pages to refresh, Pages.csv",
      result: {
        kind: "seo_refresh", file: { id: "file_a", name: "Pages.csv", rowCount: 3, uploadedAt: 1 }, periods: { now: "Last 28 days", before: "Previous 28 days" }, notes: [],
        pages: [{ url: "https://shop.test/coat", now: { clicks: 40, impressions: 900, position: null }, before: { clicks: 100, impressions: 1000, position: 3.1 } }],
      },
    });
    const brief = job("f", {
      kind: "seo_brief", title: "Brief: clean a coat",
      result: {
        kind: "seo_brief", phrase: "clean a coat", question: "How do I clean a coat?", title: "Clean a coat", description: "Brush it.",
        page: { url: "https://shop.test/coat", title: "Coats", description: null, words: 300, checks: [{ name: "Text", state: "fine", detail: "300 words." }, { name: "Description", state: "fix", detail: "The page has no description." }] },
        results: [{ title: "Wool guide", url: "https://wool.test/" }], outline: [{ heading: "Brush first", points: ["Use a soft brush."] }],
        missing: [{ text: "How to remove a stain", source: { title: "Stains", url: "https://stains.test/" } }],
        links: [{ title: "Brushes", url: "https://shop.test/brushes", why: "It sells the brush." }], toCheck: ["Wash at 30 degrees."], notes: [],
      },
    });
    const posts: [string, unknown][] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method !== "POST") return Response.json(url.startsWith("/api/files") ? { files: url.includes("personal") ? [{ id: "file_a", name: "Pages.csv", mime: "text/csv", scope: "personal", updatedAt: 1 }] : [] } : { jobs: [] });
      posts.push([url, JSON.parse(String(init.body))]);
      return Response.json({ job: url.endsWith("seo-refresh") ? lost : brief }, { status: 201 });
    }));
    render(<JobsView workspaceId={null} />);
    expect(screen.getAllByRole("tab", { name: "SEO" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("tab", { name: "SEO" }));
    await screen.findByRole("option", { name: /Pages.csv/ });
    fireEvent.change(screen.getByLabelText("File"), { target: { value: "file_a" } });
    fireEvent.click(screen.getByRole("button", { name: "Find the pages" }));

    expect(await screen.findByText("Clicks 100 before, 40 now. Impressions 1,000 before, 900 now. Position 3.1 before, not given now.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Write a brief for https://shop.test/coat" }));
    expect((screen.getByLabelText("Page address (optional)") as HTMLInputElement).value).toBe("https://shop.test/coat");
    fireEvent.change(screen.getByLabelText("Search phrase"), { target: { value: "clean a coat" } });
    fireEvent.click(screen.getByRole("button", { name: "Write the brief" }));

    expect(await screen.findByText("How do I clean a coat?")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Stains" }).getAttribute("href")).toBe("https://stains.test/");
    // What needs work comes before what is fine.
    const checks = within(screen.getByRole("heading", { name: "The page now" }).closest("section")!).getAllByRole("listitem");
    expect(checks.map((item) => item.textContent)).toEqual(["FixDescription. The page has no description.", "FineText. 300 words."]);
    fireEvent.click(screen.getByRole("button", { name: "Save as a note" }));
    expect(await screen.findByRole("button", { name: "Saved in Notes" })).toBeTruthy();
    expect(posts.slice(0, 2)).toEqual([
      ["/api/jobs/seo-refresh", { fileId: "file_a" }],
      ["/api/jobs/seo-brief", { url: "https://shop.test/coat", phrase: "clean a coat" }],
    ]);
    const { markdown } = posts[2]![1] as { markdown: string };
    expect(markdown).toContain("- How to remove a stain (see Stains: https://stains.test/)");
    expect(markdown).toContain("- Description: The page has no description.");
    expect(markdown).not.toContain("300 words");
  });

  it("prepares a meeting from an invite and an earlier call, and marks a point that has no proof", async () => {
    const job: AgentJob = {
      id: "job_gggggggggggggggggggggggg", kind: "meeting_prep", title: "Prep: Launch review", status: "ready", error: null, createdAt: 1, updatedAt: 1,
      result: {
        kind: "meeting_prep", purpose: "You review the launch.", people: [{ name: "Lee", about: "Owns the logo." }], history: [],
        open: [
          { text: "Send the logo files", owner: "Lee", due: "Friday", proof: { from: "call", quote: "Send the logo files, owner: Lee" } },
          { text: "Agree the budget", owner: null, due: null, proof: null },
        ],
        company: [{ text: "It has 12 shops.", source: { title: "About", url: "https://harbour.test/about" } }], questions: ["Is the logo ready?"], toCheck: [], notes: [],
      },
    };
    const posts: [string, unknown][] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method !== "POST") return Response.json({ jobs: [ready, { ...ready, id: "job_h", title: "Failed call", status: "failed" }] });
      posts.push([url, JSON.parse(String(init.body))]);
      return Response.json({ job }, { status: 201 });
    }));
    render(<JobsView workspaceId={null} />);
    fireEvent.click(screen.getByRole("tab", { name: "Meeting prep" }));
    const calls = await screen.findByLabelText("Earlier call (optional)");
    expect(within(calls).queryByText(/Failed call/)).toBeNull();
    fireEvent.change(calls, { target: { value: ready.id } });
    fireEvent.change(screen.getByLabelText("Invite"), { target: { value: "Launch review" } });
    fireEvent.click(screen.getByRole("button", { name: "Write the brief" }));

    expect(await screen.findByText("You review the launch.")).toBeTruthy();
    expect(within(screen.getByText("Send the logo files").closest("li")!).getByText("From the earlier call")).toBeTruthy();
    expect(within(screen.getByText("Agree the budget").closest("li")!).getByText(/No matching line/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save as a note" }));
    expect(await screen.findByRole("button", { name: "Saved in Notes" })).toBeTruthy();
    expect(posts[0]).toEqual(["/api/jobs/meeting-prep", { invite: "Launch review", notes: "", callJobId: ready.id, company: "", website: "" }]);
    const { title, markdown } = posts[1]![1] as { title: string; markdown: string };
    expect(title).toBe("Prep: Launch review");
    expect(markdown).toContain("- Send the logo files (Lee, Friday)\n- Agree the budget (check this one)");
    expect(markdown).toContain("- It has 12 shops. (About: https://harbour.test/about)");
  });

  it("does not send an earlier call again after somebody deleted it", async () => {
    let listed = [ready, { ...ready, id: "job_other", title: "Other call" }];
    const posts: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method !== "POST") return Response.json({ jobs: listed });
        posts.push(JSON.parse(String(init.body)).callJobId);
        listed = listed.slice(1);
        return Response.json({ error: "This earlier call is gone." }, { status: 404 });
      }),
    );
    render(<JobsView workspaceId={null} initialKind="meeting_prep" />);
    fireEvent.change(await screen.findByLabelText("Earlier call (optional)"), {
      target: { value: ready.id },
    });
    fireEvent.change(screen.getByLabelText("Invite"), { target: { value: "Launch review" } });
    fireEvent.click(screen.getByRole("button", { name: "Write the brief" }));
    await screen.findByRole("alert");
    await waitFor(() => expect(screen.queryByRole("option", { name: /Launch call/ })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Write the brief" }));
    await waitFor(() => expect(posts).toEqual([ready.id, ""]));
  });

  it("lists a job of a kind that this page does not know yet", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ jobs: [{ ...ready, kind: "from_the_future" }] })));
    render(<JobsView workspaceId={null} />);
    expect(await screen.findByText(/^Job · Ready/)).toBeTruthy();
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
