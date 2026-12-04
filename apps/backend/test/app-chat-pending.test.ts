import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadThreadMessages } from "../../frontend/src/agent-threads";

// Regression guard for the one-shot 403 on
// /agents/coding-orchestrator/identity-pending/get-messages.
//
// useAgentChat's prefetch gate is `getInitialMessages ? true : !!agentUrl`.
// The pending placeholder URL is truthy, so making getInitialMessages
// conditional on `orchestratorName === null` only covers the pending render —
// on the transition render (name resolved, socket object still holding the
// old URL for one render) the default fetch fires against identity-pending
// and the Worker correctly 403s it. The callback must therefore be
// unconditional and gate on the resolved `name` instead.
const appSource = readFileSync(
  join(import.meta.dirname, "..", "..", "frontend", "src", "app.tsx"),
  "utf8",
);

describe("app chat initial-message prefetch", () => {
  it("disables private sockets until both identity and workspace authority resolve", () => {
    expect(appSource).toContain("enabled: privateDataEnabled");
    expect(appSource).toMatch(
      /signedIn\s*&&\s*workspaceAuthorityReady\s*&&\s*!teamDirectory\.error\s*&&\s*!teamWorkspaceId\s*&&\s*!restrictedTeamMember/,
    );
  });

  it("never lets the default prefetch fire while the placeholder name is in use", () => {
    // A conditional `cond ? fn : undefined` re-exposes the default fetch on
    // the transition render — that is the regression.
    expect(appSource).not.toMatch(
      /getInitialMessages:\s*[^;]*\?\s*[^;]*:\s*undefined/,
    );
  });

  it("blocks a stale placeholder but loads the active named session history", async () => {
    const messages = [{ id: "persisted-message", role: "user", parts: [] }];
    const request = vi.fn().mockResolvedValue(Response.json(messages));
    vi.stubGlobal("fetch", request);
    try {
      const active = { current: "web:owner:named-session" };
      expect(await loadThreadMessages("identity-pending", "http://worker/pending", active)).toEqual([]);
      expect(request).not.toHaveBeenCalled();
      expect(await loadThreadMessages(active.current, "http://worker/named", active)).toEqual(messages);
      expect(request).toHaveBeenCalledExactlyOnceWith("http://worker/named/get-messages", { credentials: "include" });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
