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
});
