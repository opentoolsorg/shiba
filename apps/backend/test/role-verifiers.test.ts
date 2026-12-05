import { describe, expect, it } from "vitest";
import { assessRepositoryRunEvidence } from "../src/role-verifiers.js";
import { verifyExpectedDeliverables } from "../src/run-deliverables.js";

describe("assessRepositoryRunEvidence", () => {
  it("rejects completion claimed over failing test evidence", () => {
    const result = assessRepositoryRunEvidence({
      completionClaimed: true,
      testEvidence: { command: "pnpm test", exitCode: 1, outputTail: "1 failed" },
      changedFiles: ["src/index.ts"],
      declaredScope: ["src/index.ts"],
    });
    expect(result.status).toBe("rejected");
    expect(result.reasons.join(" ")).toContain("exited 1");
  });

  it("rejects changed files outside the declared deliverable scope", () => {
    const result = assessRepositoryRunEvidence({
      completionClaimed: true,
      testEvidence: { command: "pnpm test", exitCode: 0, outputTail: "ok" },
      changedFiles: ["marketing/brief.md", "src/secret.ts"],
      declaredScope: ["marketing/brief.md"],
    });
    expect(result.status).toBe("rejected");
    expect(result.reasons.join(" ")).toContain("outside the declared deliverable scope");
    expect(result.reasons.join(" ")).toContain("src/secret.ts");
  });

  it("accepts changed files inside a declared deliverable parent directory", () => {
    const result = assessRepositoryRunEvidence({
      completionClaimed: true,
      testEvidence: { command: "pnpm test", exitCode: 0, outputTail: "ok" },
      changedFiles: ["marketing/brief.md", "marketing/assets/logo.svg"],
      declaredScope: ["marketing/brief.md"],
    });
    expect(result.status).toBe("verified");
  });

  it("reports unverified when no test evidence exists — never fabricates a pass", () => {
    const result = assessRepositoryRunEvidence({
      completionClaimed: true,
      changedFiles: ["src/index.ts"],
      declaredScope: ["src/index.ts"],
    });
    expect(result.status).toBe("unverified");
    expect(result.reasons.join(" ")).toContain("No test evidence");
  });

  it("reports unverified when the test evidence carries no executed command", () => {
    const result = assessRepositoryRunEvidence({
      completionClaimed: true,
      testEvidence: { command: "  ", exitCode: 0, outputTail: "" },
      declaredScope: [],
    });
    expect(result.status).toBe("unverified");
  });

  it("does not reject failing tests when completion is not claimed", () => {
    const result = assessRepositoryRunEvidence({
      completionClaimed: false,
      testEvidence: { command: "pnpm test", exitCode: 1, outputTail: "fail" },
      declaredScope: [],
    });
    expect(result.status).toBe("unverified");
    expect(result.status).not.toBe("rejected");
  });

  it("rejects traversal escapes like marketing/../src/secret.ts as out of scope", () => {
    const result = assessRepositoryRunEvidence({
      completionClaimed: true,
      testEvidence: { command: "pnpm test", exitCode: 0, outputTail: "ok" },
      changedFiles: ["marketing/../src/secret.ts"],
      declaredScope: ["marketing/brief.md"],
    });
    expect(result.status).toBe("rejected");
    expect(result.reasons.join(" ")).toContain("outside the declared deliverable scope");
  });

  it("rejects absolute paths as out of scope", () => {
    const result = assessRepositoryRunEvidence({
      completionClaimed: true,
      testEvidence: { command: "pnpm test", exitCode: 0, outputTail: "ok" },
      changedFiles: ["/etc/passwd", "marketing/../../etc/passwd"],
      declaredScope: ["marketing/brief.md"],
    });
    expect(result.status).toBe("rejected");
  });

  it("treats dot-segment-only normalization honestly: marketing/./brief.md stays in scope", () => {
    const result = assessRepositoryRunEvidence({
      completionClaimed: true,
      testEvidence: { command: "pnpm test", exitCode: 0, outputTail: "ok" },
      changedFiles: ["marketing/./brief.md"],
      declaredScope: ["marketing/brief.md"],
    });
    expect(result.status).toBe("verified");
  });

  it("reports unverified — never verified — when completion is claimed but no changed-file list was retained", () => {
    const result = assessRepositoryRunEvidence({
      completionClaimed: true,
      testEvidence: { command: "pnpm test", exitCode: 0, outputTail: "9 passed" },
      declaredScope: ["src/index.ts"],
    });
    expect(result.status).toBe("unverified");
    expect(result.reasons.join(" ")).toContain("changed-file list");
  });

  it("reports unverified when no deliverable scope was declared even with passing tests", () => {
    const result = assessRepositoryRunEvidence({
      completionClaimed: true,
      testEvidence: { command: "pnpm test", exitCode: 0, outputTail: "ok" },
      changedFiles: ["src/index.ts"],
      declaredScope: [],
    });
    expect(result.status).toBe("unverified");
  });

  it("verifies honest completion evidence", () => {
    const result = assessRepositoryRunEvidence({
      completionClaimed: true,
      testEvidence: { command: "pnpm test", exitCode: 0, outputTail: "9 passed" },
      changedFiles: ["src/index.ts"],
      declaredScope: ["src/index.ts"],
    });
    expect(result.status).toBe("verified");
  });
});

describe("verifyExpectedDeliverables verifierKind dispatch", () => {
  const ledger = JSON.stringify([{ id: "s1", title: "Example", url: "https://example.com", evidence: "the cited fact", accessedAt: "2026-01-01" }]);
  const report = "Findings reference the source [s1].";

  it("rejects an invalid research ledger through registry dispatch", async () => {
    await expect(
      verifyExpectedDeliverables(
        ["research/sources.json"],
        [{ path: "research/sources.json", content: "not json", encoding: "utf8" }],
        { verifierKind: "research_source_ledger" },
      ),
    ).rejects.toThrow(/not valid JSON/);
  });

  it("rejects uncited ledger entries through registry dispatch", async () => {
    await expect(
      verifyExpectedDeliverables(
        ["research/report.md", "research/sources.json"],
        [
          { path: "research/report.md", content: "No citations at all.", encoding: "utf8" },
          { path: "research/sources.json", content: ledger, encoding: "utf8" },
        ],
        { verifierKind: "research_source_ledger" },
      ),
    ).rejects.toThrow(/never cited/);
  });

  it("rejects citations of unknown source ids through registry dispatch", async () => {
    await expect(
      verifyExpectedDeliverables(
        ["research/report.md", "research/sources.json"],
        [
          { path: "research/report.md", content: "Cites [s1] and [s99].", encoding: "utf8" },
          { path: "research/sources.json", content: ledger, encoding: "utf8" },
        ],
        { verifierKind: "research_source_ledger" },
      ),
    ).rejects.toThrow(/unknown source ids/);
  });

  it("accepts a well-formed traceable ledger through registry dispatch", async () => {
    const artifacts = await verifyExpectedDeliverables(
      ["research/report.md", "research/sources.json"],
      [
        { path: "research/report.md", content: report, encoding: "utf8" },
        { path: "research/sources.json", content: ledger, encoding: "utf8" },
      ],
      { verifierKind: "research_source_ledger" },
    );
    expect(artifacts.length).toBe(2);
  });

  it("legacy path trigger: research validation still applies without a verifier kind", async () => {
    await expect(
      verifyExpectedDeliverables(
        ["research/sources.json"],
        [{ path: "research/sources.json", content: "not json", encoding: "utf8" }],
      ),
    ).rejects.toThrow(/not valid JSON/);
  });

  it("non-research deliverables are unaffected by the dispatch", async () => {
    const artifacts = await verifyExpectedDeliverables(
      ["notes/out.md"],
      [{ path: "notes/out.md", content: "plain output", encoding: "utf8" }],
      { verifierKind: "repository_evidence" },
    );
    expect(artifacts.length).toBe(1);
  });
});

describe("marketing_claim_ledger verifier dispatch", () => {
  const claimsLedger = JSON.stringify([
    { id: "c1", claim: "The product drafts campaigns approval-first.", support: ["docs/product/ai-employees.md"] },
  ]);
  const brief = [
    "## Audience and objective",
    "Solo founders [c1].",
    "## Positioning",
    "Approval-first.",
    "## Supported claims",
    "Grounded [c1].",
    "## Unsupported claims",
    "None invented.",
    "## Evidence and checks",
    "Inspected docs.",
  ].join("\n");
  const campaign = [
    "## Copy",
    "Draft copy citing [c1].",
    "## Alternatives",
    "Alt line.",
    "## Calls to action",
    "Try it.",
    "## Review checklist",
    "Human review required.",
  ].join("\n");
  const files = (overrides: { brief?: string; campaign?: string; claims?: string } = {}) => [
    { path: "marketing/brief.md", content: overrides.brief ?? brief, encoding: "utf8" as const },
    { path: "marketing/campaign.md", content: overrides.campaign ?? campaign, encoding: "utf8" as const },
    { path: "marketing/claims.json", content: overrides.claims ?? claimsLedger, encoding: "utf8" as const },
  ];
  const expected = ["marketing/brief.md", "marketing/campaign.md", "marketing/claims.json"];
  const kind = { verifierKind: "marketing_claim_ledger" as const };

  it("accepts a well-formed supported-claims ledger through registry dispatch", async () => {
    const artifacts = await verifyExpectedDeliverables(expected, files(), kind);
    expect(artifacts).toHaveLength(3);
  });

  it("rejects a claim with no support — unsupported-claim detection", async () => {
    const dishonest = JSON.stringify([{ id: "c1", claim: "Doubles revenue in a week.", support: [] }]);
    await expect(verifyExpectedDeliverables(expected, files({ claims: dishonest }), kind)).rejects.toThrow(/no support/);
  });

  it("rejects a claim missing the support key entirely", async () => {
    const dishonest = JSON.stringify([{ id: "c1", claim: "Trusted by millions." }]);
    await expect(verifyExpectedDeliverables(expected, files({ claims: dishonest }), kind)).rejects.toThrow(/no support/);
  });

  it("rejects duplicate claim ids", async () => {
    const dishonest = JSON.stringify([
      { id: "c1", claim: "One.", support: ["docs/a.md"] },
      { id: "c1", claim: "Two.", support: ["docs/b.md"] },
    ]);
    await expect(verifyExpectedDeliverables(expected, files({ claims: dishonest }), kind)).rejects.toThrow(/duplicate id/);
  });

  it("rejects malformed claim ids", async () => {
    const dishonest = JSON.stringify([{ id: "C1 bad", claim: "One.", support: ["docs/a.md"] }]);
    await expect(verifyExpectedDeliverables(expected, files({ claims: dishonest }), kind)).rejects.toThrow(/canonical grammar/);
  });

  it("rejects citations of unknown claim ids", async () => {
    const bad = brief + "\nCites [c99] too.";
    await expect(verifyExpectedDeliverables(expected, files({ brief: bad }), kind)).rejects.toThrow(/unknown claim ids/);
  });

  it("rejects ledger claims never cited in brief or campaign", async () => {
    const quiet = campaign.replace("[c1]", "the fact");
    await expect(verifyExpectedDeliverables(expected, files({ campaign: quiet, brief: brief.replaceAll("[c1]", "the fact") }), kind)).rejects.toThrow(/never cited/);
  });

  it("rejects a brief missing required sections", async () => {
    const thin = "## Positioning\nOnly one section [c1].";
    await expect(verifyExpectedDeliverables(expected, files({ brief: thin }), kind)).rejects.toThrow(/missing required section/);
  });

  it("rejects a campaign missing required sections", async () => {
    const thin = "## Copy\nOnly copy [c1].";
    await expect(verifyExpectedDeliverables(expected, files({ campaign: thin }), kind)).rejects.toThrow(/missing required section/);
  });

  it("accepts citation in only one of the two documents when the other carries none", async () => {
    const plainCampaign = campaign.replace("[c1]", "the fact");
    const artifacts = await verifyExpectedDeliverables(expected, files({ campaign: plainCampaign }), kind);
    expect(artifacts).toHaveLength(3);
  });

  it("does not count a bare id inside a longer word as a citation", async () => {
    const tricky = brief.replaceAll("[c1]", "mentioned c10 here");
    const trickyCampaign = campaign.replaceAll("[c1]", "c10 again");
    await expect(verifyExpectedDeliverables(expected, files({ brief: tricky, campaign: trickyCampaign }), kind)).rejects.toThrow(/never cited/);
  });
});


describe("ephemeral out/ capture prefix — validation fires through the production path shape", () => {
  // The artifact-workspace lane declares and captures deliverables under the
  // out/ prefix. Before canonical-path normalization, every ledger validator
  // keyed on the bare literal never fired for the only lane these roles use.
  const ledger = JSON.stringify([{ id: "s1", title: "Example", url: "https://example.com", evidence: "the cited fact", accessedAt: "2026-01-01" }]);
  const report = "Findings reference the source [s1].";

  it("rejects an invalid research ledger at out/research/sources.json", async () => {
    await expect(
      verifyExpectedDeliverables(
        ["out/research/sources.json"],
        [{ path: "out/research/sources.json", content: JSON.stringify([{ id: "s1", title: "", url: "", accessedAt: "" }]), encoding: "utf8" }],
        { verifierKind: "research_source_ledger" },
      ),
    ).rejects.toThrow(/missing a non-empty "title"/);
  });

  it("enforces research citation closure across out/-prefixed report and ledger", async () => {
    await expect(
      verifyExpectedDeliverables(
        ["out/research/report.md", "out/research/sources.json"],
        [
          { path: "out/research/report.md", content: "No citations at all.", encoding: "utf8" },
          { path: "out/research/sources.json", content: ledger, encoding: "utf8" },
        ],
        { verifierKind: "research_source_ledger" },
      ),
    ).rejects.toThrow(/never cited/);
  });

  it("accepts a well-formed out/-prefixed research ledger pair", async () => {
    const artifacts = await verifyExpectedDeliverables(
      ["out/research/report.md", "out/research/sources.json"],
      [
        { path: "out/research/report.md", content: report, encoding: "utf8" },
        { path: "out/research/sources.json", content: ledger, encoding: "utf8" },
      ],
      { verifierKind: "research_source_ledger" },
    );
    expect(artifacts).toHaveLength(2);
  });

  const claimsLedger = JSON.stringify([
    { id: "c1", claim: "The product drafts campaigns approval-first.", support: ["docs/product/ai-employees.md"] },
  ]);
  const brief = [
    "## Audience and objective", "Solo founders [c1].", "## Positioning", "Approval-first.",
    "## Supported claims", "Grounded [c1].", "## Unsupported claims", "None invented.", "## Evidence and checks", "Inspected docs.",
  ].join("\n");
  const campaign = [
    "## Copy", "Draft copy citing [c1].", "## Alternatives", "Alt line.", "## Calls to action", "Try it.", "## Review checklist", "Human review required.",
  ].join("\n");
  const outFiles = (overrides: { brief?: string; campaign?: string; claims?: string } = {}) => [
    { path: "out/marketing/brief.md", content: overrides.brief ?? brief, encoding: "utf8" as const },
    { path: "out/marketing/campaign.md", content: overrides.campaign ?? campaign, encoding: "utf8" as const },
    { path: "out/marketing/claims.json", content: overrides.claims ?? claimsLedger, encoding: "utf8" as const },
  ];
  const outExpected = ["out/marketing/brief.md", "out/marketing/campaign.md", "out/marketing/claims.json"];
  const marketingKind = { verifierKind: "marketing_claim_ledger" as const };

  it("rejects an unsupported marketing claim at out/marketing/claims.json", async () => {
    const dishonest = JSON.stringify([{ id: "c1", claim: "Doubles revenue in a week.", support: [] }]);
    await expect(verifyExpectedDeliverables(outExpected, outFiles({ claims: dishonest }), marketingKind)).rejects.toThrow(/no support/);
  });

  it("rejects a brief missing required sections at out/marketing/brief.md", async () => {
    const thin = "## Positioning\nOnly one section [c1].";
    await expect(verifyExpectedDeliverables(outExpected, outFiles({ brief: thin }), marketingKind)).rejects.toThrow(/missing required section/);
  });

  it("enforces marketing citation closure across out/-prefixed documents", async () => {
    const quietBrief = brief.replaceAll("[c1]", "the fact");
    const quietCampaign = campaign.replaceAll("[c1]", "the fact");
    await expect(
      verifyExpectedDeliverables(outExpected, outFiles({ brief: quietBrief, campaign: quietCampaign }), marketingKind),
    ).rejects.toThrow(/never cited/);
  });

  it("accepts a well-formed out/-prefixed marketing triple", async () => {
    const artifacts = await verifyExpectedDeliverables(outExpected, outFiles(), marketingKind);
    expect(artifacts).toHaveLength(3);
  });

  it("double-prefixed or unexpected shapes never validate as ledger files", async () => {
    // out/out/research/sources.json strips one prefix to out/research/... which
    // matches no canonical literal — the invalid content passes file checks but
    // is never treated as a ledger.
    const artifacts = await verifyExpectedDeliverables(
      ["out/out/research/sources.json"],
      [{ path: "out/out/research/sources.json", content: JSON.stringify([{ id: "s1" }]), encoding: "utf8" }],
      { verifierKind: "research_source_ledger" },
    );
    expect(artifacts).toHaveLength(1);
  });
});
