import { describe, expect, it, vi } from "vitest";
import type { UIMessage } from "ai";
import {
  extractCompletedDiff,
  extractPendingApprovals,
  formatDuration,
  formatToolOutput,
  pullRequestLabel,
  pullRequestPhase,
  pullRequestPhaseOf,
  pullRequestWorkStatus,
  readPromptParam,
  runsListUrl,
  statusLabel,
} from "./ui-helpers";

describe("extractPendingApprovals", () => {
  const work: UIMessage = { id: "work", role: "user", metadata: { shibaTask: { computer: true } }, parts: [] };
  const delegate: UIMessage = {
    id: "delegate",
    role: "assistant",
    parts: [{
      type: "tool-delegate_coding_task",
      state: "approval-requested",
      toolCallId: "tool-call",
      approval: { id: "stream-approval" },
      input: { task: "Verify the example" },
    }],
  };

  it("discloses the preceding composer opt-in before the frozen approval arrives", () => {
    expect(extractPendingApprovals([work, delegate])).toEqual([
      expect.objectContaining({ approvalId: "stream-approval", computer: true, input: { task: "Verify the example" } }),
    ]);
    expect(extractPendingApprovals([delegate, work])[0]?.computer).toBeUndefined();
    expect(extractPendingApprovals([work, { id: "new", role: "user", parts: [] }, delegate])[0]?.computer).toBeUndefined();
  });

  it("uses the exact frozen approval's choice instead of the composer once fetched", () => {
    const unrelated = { approvalId: "different-call", computer: false };
    expect(extractPendingApprovals([work, delegate], [unrelated])[0]?.computer).toBe(true);
    expect(extractPendingApprovals([work, delegate], [{ approvalId: "tool-call", computer: false }])[0]?.computer).toBe(false);
    expect(extractPendingApprovals([delegate], [{ approvalId: "tool-call", payload: { computer: true } }])[0]?.computer).toBe(true);
  });
});

describe("extractCompletedDiff", () => {
  const marker = "SHIBA_AI_COWORKER_CODING_RESULT_JSON";
  const patch = "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new\n";

  it("prefers the authoritative diff over a summary containing protocol metadata", () => {
    const summary = `Completed task.\n${patch}${marker}\n${JSON.stringify({ status: "succeeded", diff: "metadata, not a patch" })}`;
    expect(extractCompletedDiff({ status: "completed", diff: patch, summary })).toBe(patch);
  });

  it("removes the result envelope from a legacy summary while retaining the patch's final newline", () => {
    const summary = `Completed task.\n${patch}${marker}\n${JSON.stringify({ status: "succeeded", changedFiles: ["src/a.ts"] })}`;
    expect(extractCompletedDiff({ status: "completed", summary })).toBe(patch);
  });

  it("recognizes a CRLF marker line without changing the patch's line endings", () => {
    const windowsPatch = patch.replace(/\n/g, "\r\n");
    const summary = `Completed task.\r\n${windowsPatch}${marker}\r\n{"status":"succeeded"}`;
    expect(extractCompletedDiff({ status: "completed", summary })).toBe(windowsPatch);
  });

  it("preserves added, removed, context and inline marker text inside actual patch lines", () => {
    const markerPatch = `diff --git a/protocol.txt b/protocol.txt\n--- a/protocol.txt\n+++ b/protocol.txt\n@@ -1,2 +1,3 @@\n-${marker}\n+${marker}\n ${marker}\n+const result = "${marker}";\n`;
    const summary = `${markerPatch}${marker}\n{"status":"succeeded"}`;
    expect(extractCompletedDiff({ status: "completed", summary })).toBe(markerPatch);
  });

  it.each([`${marker}_EXTRA`, `${marker} trailing text`, ` ${marker}`])(
    "does not mistake a non-protocol line %s for the exact result boundary", (line) => {
      const summary = `${patch}${line}\n`;
      expect(extractCompletedDiff({ status: "completed", summary })).toBe(summary);
    },
  );

  it("preserves a legacy patch summary that has no result envelope", () => {
    expect(extractCompletedDiff({ status: "completed", summary: `Task finished.\n${patch}` })).toBe(patch);
    expect(extractCompletedDiff({ status: "completed", summary: "Task finished without a patch." })).toBeNull();
  });
});

describe("runsListUrl", () => {
  it("requests the lean summary projection for ordinary views", () => {
    expect(runsListUrl("sess-1", false, false)).toBe("/api/runs?view=summary");
    expect(runsListUrl("sess-1", true, false)).toBe(
      "/api/runs?session=sess-1&view=summary",
    );
  });

  it("requests the full payload only for detail views", () => {
    expect(runsListUrl("sess-1", false, true)).toBe("/api/runs");
    expect(runsListUrl("a b", true, true)).toBe("/api/runs?session=a+b");
  });
});

describe("formatDuration", () => {
  it.each([
    [0, "under 1s"],
    [499, "under 1s"],
    [500, "under 1s"],
    [999, "under 1s"],
    [1000, "1s"],
    [1500, "1s"],
    [59_000, "59s"],
    [59_999, "59s"],
    [60_000, "1m"],
    [61_000, "1m 1s"],
    [119_999, "1m 59s"],
    [120_000, "2m"],
    [3_599_000, "59m 59s"],
    [3_600_000, "1h"],
    [5_400_000, "1h 30m"],
    [3_661_000, "1h 1m"],
    [86_399_000, "23h 59m"],
    [86_400_000, "1d"],
    [90_000_000, "1d 1h"],
    [176_400_000, "2d 1h"],
    [183_600_000, "2d 3h"],
  ])("formats %i ms as %s", (ms, expected) => {
    expect(formatDuration(ms)).toBe(expected);
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    "clamps invalid duration %s to under 1s",
    (ms) => {
      expect(formatDuration(ms)).toBe("under 1s");
    },
  );
});

describe("formatToolOutput", () => {
  const partWith = (output: unknown) =>
    ({ type: "tool-x", output }) as never;

  it("returns null for missing output and raw strings verbatim", () => {
    expect(formatToolOutput(partWith(undefined))).toBeNull();
    expect(formatToolOutput(partWith(null))).toBeNull();
    expect(formatToolOutput(partWith("done"))).toBe("done");
  });

  it("memoizes serialization by output object identity", () => {
    const spy = vi.spyOn(JSON, "stringify");
    const output = { files: ["a.ts", "b.ts"], ok: true };
    const first = formatToolOutput(partWith(output));
    const second = formatToolOutput(partWith(output));
    expect(second).toBe(first);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it("reserializes a different output object", () => {
    const spy = vi.spyOn(JSON, "stringify");
    formatToolOutput(partWith({ n: 1 }));
    formatToolOutput(partWith({ n: 2 }));
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });
});

describe("readPromptParam", () => {
  it("prefills prompt and strips it from search, leaving other params intact", () => {
    const { prompt, nextSearch } = readPromptParam("?tab=activity&prompt=fix%20the%20login%20bug");
    expect(prompt).toBe("fix the login bug");
    expect(nextSearch).toBe("?tab=activity");
  });

  it("returns empty nextSearch when prompt is the only param", () => {
    const { prompt, nextSearch } = readPromptParam("?prompt=fix%20the%20login%20bug");
    expect(prompt).toBe("fix the login bug");
    expect(nextSearch).toBe("");
  });

  it("returns null prompt and preserves search when prompt param is absent", () => {
    const { prompt, nextSearch } = readPromptParam("?tab=dashboard");
    expect(prompt).toBeNull();
    expect(nextSearch).toBe("?tab=dashboard");
  });

  it("returns null prompt when search is empty", () => {
    const { prompt, nextSearch } = readPromptParam("");
    expect(prompt).toBeNull();
    expect(nextSearch).toBe("");
  });

  it("ignores empty or whitespace-only prompt values", () => {
    expect(readPromptParam("?prompt=").prompt).toBeNull();
    expect(readPromptParam("?prompt=%20%20").prompt).toBeNull();
  });

  it("caps prefilled prompt text at 4000 characters", () => {
    const longPrompt = "x".repeat(5000);
    const { prompt, nextSearch } = readPromptParam(`?prompt=${longPrompt}`);
    expect(prompt?.length).toBe(4000);
    expect(prompt).toBe("x".repeat(4000));
    expect(nextSearch).toBe("");
  });
});

describe("pull request phase", () => {
  it("reads open, draft, merged and closed from the observed state", () => {
    expect(pullRequestPhase({ state: "open", draft: false })).toBe("open");
    expect(pullRequestPhase({ state: "open", draft: true })).toBe("draft");
    expect(pullRequestPhase({ state: "open" })).toBe("open");
    expect(pullRequestPhase({ state: "merged", draft: false })).toBe("merged");
    expect(pullRequestPhase({ state: "closed", draft: false })).toBe("closed");
  });

  it("never invents a state: no projection or no observed state reads as linked", () => {
    expect(pullRequestPhase(undefined)).toBe("linked");
    expect(pullRequestPhase({})).toBe("linked");
    expect(pullRequestPhaseOf("something-new", undefined)).toBe("linked");
  });

  it("a settled pull request is never a draft even when GitHub keeps the flag", () => {
    expect(pullRequestPhase({ state: "merged", draft: true })).toBe("merged");
    expect(pullRequestPhase({ state: "closed", draft: true })).toBe("closed");
  });

  it("labels each phase and keeps the legacy pr-open status reading as linked", () => {
    expect((["linked", "draft", "open", "merged", "closed"] as const).map(pullRequestLabel)).toEqual([
      "PR linked", "PR draft", "PR open", "PR merged", "PR closed",
    ]);
    expect(statusLabel("pr-open")).toBe("PR linked");
    for (const phase of ["linked", "draft", "open", "merged", "closed"] as const) {
      expect(statusLabel(pullRequestWorkStatus(phase))).toBe(pullRequestLabel(phase));
    }
  });
});

