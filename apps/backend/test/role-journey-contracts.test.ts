import { describe, expect, it } from "vitest";
import type { CustomAgentConfig, EmployeeGoalPlan } from "@shiba/shared";
import {
  EMPLOYEE_ROLE_JOURNEY_CONTRACTS,
  evaluateEmployeeGoalReadiness,
  roleJourneyContractFor,
} from "../src/role-journey-contracts.js";

function plan(lane: EmployeeGoalPlan["executionLaneKind"], requiredResources: EmployeeGoalPlan["requiredResources"] = []): EmployeeGoalPlan {
  return { summary: "Plan", executionLaneKind: lane, ...(lane === "repository" ? { repository: { repoUrl: "https://github.com/acme/app", baseBranch: "main" } } : {}), tasks: [], requiredResources, questions: [] };
}
function config(roleTemplateId: CustomAgentConfig["roleTemplateId"]): CustomAgentConfig {
  return { name: "Employee", instructions: "Do the work.", roleTemplateId };
}
function evidence(overrides: Partial<Parameters<typeof evaluateEmployeeGoalReadiness>[0]>) {
  return {
    profile: { exists: true, archived: false, versionMatches: true, config: config("engineering") },
    plan: plan("repository"),
    deliverableContract: { kind: "workspace-files" as const, requiredPaths: ["research/report.md"] },
    successCriteria: [],
    executionLimits: {},
    modelRoute: "ready" as const,
    resources: [],
    ...overrides,
  };
}

describe("server-owned role journey contracts", () => {
  it("covers exactly the lane 1 role journeys without grant fields", () => {
    expect(Object.keys(EMPLOYEE_ROLE_JOURNEY_CONTRACTS).sort()).toEqual(["engineering", "marketing", "operations", "research"]);
    for (const contract of Object.values(EMPLOYEE_ROLE_JOURNEY_CONTRACTS)) {
      expect(contract).not.toHaveProperty("grants");
      expect(contract).not.toHaveProperty("resources");
      expect(contract).not.toHaveProperty("toolScopes");
    }
    expect(roleJourneyContractFor("sales")).toBeNull();
  });

  it("can be ready only when profile, lane, deliverables, model route, and resources all check out", () => {
    const result = evaluateEmployeeGoalReadiness(evidence({}));
    expect(result).toEqual({ state: "ready", reasons: [] });
  });

  it("does not let a roleTemplateId substitute for explicit resource grants", () => {
    const result = evaluateEmployeeGoalReadiness(evidence({
      plan: plan("repository", [{ capabilityId: "repo", resourceId: "github.com/acme/app" }]),
      resources: [],
    }));
    expect(result.state).toBe("blocked");
    expect(result.reasons).toEqual([expect.objectContaining({ code: "required_resource_missing", capabilityId: "repo" })]);
  });

  it("requires an exact valid repository target before the repository lane is ready", () => {
    const missing = evaluateEmployeeGoalReadiness(evidence({
      plan: { ...plan("repository"), repository: undefined },
    }));
    expect(missing.state).toBe("blocked");
    expect(missing.reasons.map((reason) => reason.code)).toContain("repository_target_missing");
    const invalid = evaluateEmployeeGoalReadiness(evidence({
      plan: { ...plan("repository"), repository: { repoUrl: "https://example.com/acme/app", baseBranch: "main" } },
    }));
    expect(invalid.state).toBe("blocked");
    expect(invalid.reasons.map((reason) => reason.code)).toContain("repository_target_invalid");
  });

  it("keeps marketing and research artifact-workspace lanes honest about required durable outputs", () => {
    const research = evaluateEmployeeGoalReadiness(evidence({
      profile: { exists: true, archived: false, versionMatches: true, config: config("research") },
      plan: plan("artifact-workspace"),
      deliverableContract: { kind: "workspace-files", requiredPaths: ["research/report.md", "research/sources.json"] },
    }));
    expect(research.state).toBe("ready");
    const marketing = evaluateEmployeeGoalReadiness(evidence({
      profile: { exists: true, archived: false, versionMatches: true, config: config("marketing") },
      plan: plan("artifact-workspace"),
    }));
    expect(marketing.state).toBe("blocked");
    expect(marketing.reasons.map((reason) => reason.code)).toContain("required_deliverable_missing");
  });

  it("does not offer team artifact execution when Worker signing is unavailable", () => {
    const result = evaluateEmployeeGoalReadiness(evidence({
      profile: { exists: true, archived: false, versionMatches: true, config: config("research") },
      plan: plan("artifact-workspace"),
      deliverableContract: { kind: "workspace-files", requiredPaths: ["research/report.md", "research/sources.json"] },
      teamWorkspace: true,
      teamExecutionSigning: "missing",
    }));
    expect(result.state).toBe("blocked");
    expect(result.reasons).toEqual([expect.objectContaining({ code: "unsupported_requirement", message: expect.stringContaining("internal signing key") })]);
    const personal = evaluateEmployeeGoalReadiness(evidence({
      profile: { exists: true, archived: false, versionMatches: true, config: config("research") },
      plan: plan("artifact-workspace"),
      deliverableContract: { kind: "workspace-files", requiredPaths: ["research/report.md", "research/sources.json"] },
      teamWorkspace: false,
      teamExecutionSigning: "missing",
    }));
    expect(personal.state).toBe("ready");
  });

  it("blocks operations supplied-events until that lane exists", () => {
    const result = evaluateEmployeeGoalReadiness(evidence({
      profile: { exists: true, archived: false, versionMatches: true, config: config("operations") },
      plan: plan("supplied-events"),
      deliverableContract: { kind: "workspace-files", requiredPaths: ["operations/runbook.md"] },
    }));
    expect(result.state).toBe("blocked");
    expect(result.reasons.map((reason) => reason.code)).toContain("lane_unimplemented");
  });

  it("reports archived or stale pinned profiles and unknown model evidence without claiming execution", () => {
    const archived = evaluateEmployeeGoalReadiness(evidence({
      profile: { exists: true, archived: true, versionMatches: true, config: config("engineering") },
    }));
    expect(archived.reasons.map((reason) => reason.code)).toContain("profile_archived");
    const unknown = evaluateEmployeeGoalReadiness(evidence({ modelRoute: "unknown" }));
    expect(unknown.state).toBe("unverified");
    expect(unknown.reasons).toEqual([expect.objectContaining({ code: "model_route_unverified" })]);
  });

  it("blocks external receipts and executable delegation rather than treating them as supported", () => {
    const receipt = evaluateEmployeeGoalReadiness(evidence({
      successCriteria: [{ id: "receipt", description: "External system accepts the result.", verification: "external_receipt" }],
    }));
    expect(receipt.state).toBe("blocked");
    expect(receipt.reasons.map((reason) => reason.code)).toContain("unsupported_requirement");
    const delegated = evaluateEmployeeGoalReadiness(evidence({
      plan: { ...plan("repository"), proposedDelegation: "Ask another employee to do it." },
    }));
    expect(delegated.state).toBe("blocked");
    expect(delegated.reasons.map((reason) => reason.code)).toContain("unsupported_requirement");
  });
});
