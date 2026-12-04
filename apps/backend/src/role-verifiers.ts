import type { RunTestEvidence } from "@shiba/shared";

/**
 * Role-keyed verifier registry (step 2a). The verifierKind declared in
 * role-journey-contracts.ts gains its first consumers here: deliverable-file
 * validation routes through the registry instead of path literals, and the
 * repository lane's retained run evidence is assessed for honesty. Only
 * research and repository have real validators; marketing and operations
 * verifier kinds remain declared-but-unimplemented.
 */
export type VerifierKind = "repository_evidence" | "marketing_claim_ledger" | "research_source_ledger" | "operations_receipt_review";

export interface RepositoryEvidenceInput {
  /** True when the run claims completion; dishonest evidence is judged against that claim. */
  completionClaimed: boolean;
  changedFiles?: readonly string[];
  testEvidence?: RunTestEvidence;
  /** Declared expected deliverable paths — the scope changed files must stay within. */
  declaredScope?: readonly string[];
}

export interface RepositoryVerification {
  status: "verified" | "rejected" | "unverified";
  reasons: string[];
}

function withinDeclaredScope(changedFile: string, declaredScope: readonly string[]): boolean {
  for (const declared of declaredScope) {
    if (changedFile === declared) return true;
    // A declared deliverable's parent directories form the allowed scope:
    // marketing/brief.md permits changes under marketing/ but nowhere else.
    const segments = declared.split("/").slice(0, -1);
    for (let depth = segments.length; depth >= 1; depth -= 1) {
      const prefix = segments.slice(0, depth).join("/") + "/";
      if (changedFile.startsWith(prefix)) return true;
    }
  }
  return false;
}

/**
 * Structural honesty assessment of a repository lane run's retained evidence.
 * Never fabricates a pass: absent evidence is unverified, not verified.
 * Rejection means the evidence itself contradicts the completion claim or the
 * declared scope — dishonest regardless of interpretation.
 */
export function assessRepositoryRunEvidence(input: RepositoryEvidenceInput): RepositoryVerification {
  const reasons: string[] = [];
  let rejected = false;

  const scope = input.declaredScope ?? [];
  if (input.changedFiles && scope.length > 0) {
    const outOfScope = input.changedFiles.filter((file) => !withinDeclaredScope(file, scope));
    if (outOfScope.length > 0) {
      rejected = true;
      reasons.push(`Changed files outside the declared deliverable scope: ${outOfScope.slice(0, 5).join(", ")}${outOfScope.length > 5 ? ` (+${outOfScope.length - 5} more)` : ""}.`);
    }
  }

  if (!input.testEvidence) {
    if (rejected) return { status: "rejected", reasons };
    return { status: "unverified", reasons: [...reasons, "No test evidence was captured for this run."] };
  }
  if (!input.testEvidence.command.trim()) {
    if (rejected) return { status: "rejected", reasons };
    return { status: "unverified", reasons: [...reasons, "Test evidence carries no executed command."] };
  }
  if (input.testEvidence.exitCode !== 0) {
    if (input.completionClaimed) {
      rejected = true;
      reasons.push(`Completion was claimed but the test command \`${input.testEvidence.command}\` exited ${input.testEvidence.exitCode}.`);
    } else {
      return { status: "unverified", reasons: [...reasons, `Test command \`${input.testEvidence.command}\` exited ${input.testEvidence.exitCode}; the run does not claim completion.`] };
    }
  }

  if (rejected) return { status: "rejected", reasons };
  if (input.completionClaimed && input.testEvidence.exitCode === 0) {
    return { status: "verified", reasons: [`Test command \`${input.testEvidence.command}\` passed and changed files stayed within the declared scope.`] };
  }
  return { status: "unverified", reasons: reasons.length ? reasons : ["Evidence is consistent but the run does not claim completion."] };
}
