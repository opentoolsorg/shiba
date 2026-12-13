import type { ChatCommandOrchestrator } from "../../src/chat-commands.js";

/** An orchestrator holding the given runs; DELETE marks one cancelled like the real cancel op. */
export function runsOrchestrator(runs: Array<{ runId: string; status: string; parentRunId?: string }>) {
  const cancelled: string[] = [];
  const stub: ChatCommandOrchestrator = {
    async fetch(request) {
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === "/api/runs") return Response.json({ runs });
      const match = /^\/api\/runs\/([^/]+)$/.exec(url.pathname);
      if (request.method === "DELETE" && match) {
        const runId = decodeURIComponent(match[1] ?? "");
        cancelled.push(runId);
        const run = runs.find((item) => item.runId === runId);
        if (run) run.status = "cancelled";
        return Response.json({ run });
      }
      return Response.json({ error: "unexpected" }, { status: 500 });
    },
  };
  return { stub, cancelled };
}
