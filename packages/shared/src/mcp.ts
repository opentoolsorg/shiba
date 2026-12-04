/**
 * MCP tool argument shapes — the zod schemas external agents validate
 * against at the `/mcp` gateway. Descriptions are the tool docs; keep
 * them in sync with the registry registrations in the backend.
 */
import { z } from "zod";
import { computerDisplaySchema, riskyComputerClickSchema } from "./computer.js";

/**
 * Names an external caller may request. Subscription harnesses are included
 * even though each is flag-gated — resolution stays deny-by-default, so an
 * unknown or disabled name fails at resolveHarness, not silently in-container.
 * Bare cursor/antigravity stay excluded: they declare no runtimes.
 */
export const HARNESS_IDS = [
  "opencode",
  "claude-code",
  "claude-subscription",
  "claude-login", // Reserved wire id; native cloud execution is unavailable.
  "codex",
  "codex-subscription",
  "grok",
  "pi",
  "antigravity-subscription",
  "cursor-subscription",
  // Shiba's own agent loop for API-key providers.
  "builtin",
  // ACP lanes — every Agent Client Protocol agent the image ships.
  "claude-acp",
  "codex-acp",
  "gemini-acp",
  "opencode-acp",
  // The generic registry lane: any ACP_REGISTRY_ALLOWLIST-ed agent,
  // `acp/<id>` as the model id.
  "acp",
] as const;
export type HarnessId = (typeof HARNESS_IDS)[number];

export const testCommandSchema = z.array(z.string().min(1)).max(8);

export const queueRunInputSchema = z.object({
  repoUrl: z.string().describe("HTTPS GitHub repository URL, e.g. https://github.com/owner/repo."),
  task: z.string().describe("The coding task to perform in the repository."),
  computer: z.boolean().optional().describe("Request a temporary desktop in the approved Cloudflare sandbox."),
  computerDisplay: computerDisplaySchema.optional().describe("Desktop size for the approved cloud computer. Defaults to 1280x800."),
  baseBranch: z.string().optional().describe("Base branch to clone. Defaults to main."),
  publishPullRequest: z
    .boolean()
    .optional()
    .describe("Open a pull request with the result. Requires GITHUB_TOKEN on the deployment."),
  harness: z
    .enum(HARNESS_IDS)
    .optional()
    .describe("Coding agent harness. Defaults to the deployment's AGENT_HARNESS."),
  codingModel: z
    .string()
    .optional()
    .describe("Coding model as provider/model, e.g. anthropic/claude-sonnet-4-6. Defaults to the deployment's per-harness model."),
  connectionId: z
    .string()
    .optional()
    .describe("Model connection id (conn_*) from the deployment's connection catalog. Defaults to the implicit gateway/secret route."),
  testCommand: testCommandSchema
    .optional()
    .describe("Project test command as an argv array, e.g. [\"pnpm\", \"test\"]."),
  commandId: z
    .string()
    .optional()
    .describe("Principal-scoped idempotency key."),
});

export type QueueRunInput = z.infer<typeof queueRunInputSchema>;

/** Trusted Worker/ACP intake may route an approval to a caller-selected thread; external MCP clients cannot. */
export const queueRunIntakeSchema = queueRunInputSchema.extend({
  threadKey: z.string().optional(),
});

export const runStatusInputSchema = z.object({
  runId: z.string().min(1).describe("Run id, e.g. agent-tool:<approvalId>."),
});

const screenRunId = z.string().min(1).describe("Run id whose sandbox screen to drive — the run must be running.");

/** PLAN-V2-NEXT computer-use tools: one screen action per call, on a live run's sandbox. */
const clickCoordinateFields = {
  x: z.number().int().min(0).describe("Horizontal pixel coordinate."),
  y: z.number().int().min(0).describe("Vertical pixel coordinate."),
  button: z.enum(["left", "middle", "right"]).optional().describe("Mouse button. Defaults to left."),
  risk: riskyComputerClickSchema.optional().describe("Declare when this click submits a form, buys, or deletes. Such clicks require confirm:true."),
  confirm: z.literal(true).optional().describe("Required with risk to confirm a submit/buy/delete click."),
};
export const screenClickInputSchema = z.object({
  runId: screenRunId,
  ...clickCoordinateFields,
});
export const screenTypeInputSchema = z.object({
  runId: screenRunId,
  text: z.string().min(1).max(4000).describe("Literal text to type — sent verbatim, never interpreted."),
});
export const screenScrollInputSchema = z.object({
  runId: screenRunId,
  dx: z.number().int().describe("Horizontal scroll pixels (negative = left)."),
  dy: z.number().int().describe("Vertical scroll pixels (negative = up)."),
});
export const screenKeyInputSchema = z.object({
  runId: screenRunId,
  keys: z.string().min(1).describe("xdotool key names, space-separated, e.g. \"ctrl+s\" or \"Return\"."),
});
export const screenShotInputSchema = z.object({
  runId: screenRunId,
});
const screenClickStepSchema = z.object({ type: z.literal("click"), ...clickCoordinateFields });
const screenStepInputSchema = z.discriminatedUnion("type", [
  screenClickStepSchema,
  z.object({ type: z.literal("type"), text: z.string().min(1).max(4000) }),
  z.object({ type: z.literal("scroll"), dx: z.number().int(), dy: z.number().int() }),
  z.object({ type: z.literal("key"), keys: z.string().min(1) }),
  z.object({ type: z.literal("shot") }),
]);
/** PLAN-V2-NEXT run_steps: up to 12 validated primitive actions serialized as one desktop operation. */
export const screenRunStepsInputSchema = z.object({
  runId: screenRunId,
  steps: z.array(screenStepInputSchema).min(1).max(12).describe("Primitive screen actions executed in order under one desktop lock."),
});
export type ScreenRunStepsInput = z.infer<typeof screenRunStepsInputSchema>;
export type ScreenClickInput = z.infer<typeof screenClickInputSchema>;
export type ScreenTypeInput = z.infer<typeof screenTypeInputSchema>;
export type ScreenScrollInput = z.infer<typeof screenScrollInputSchema>;
export type ScreenKeyInput = z.infer<typeof screenKeyInputSchema>;
export type ScreenShotInput = z.infer<typeof screenShotInputSchema>;

export type RunStatusInput = z.infer<typeof runStatusInputSchema>;

export const listRunsInputSchema = z.object({
  limit: z.number().int().min(1).max(200).optional(),
});

export type ListRunsInput = z.infer<typeof listRunsInputSchema>;

const workspaceIdField = z
  .string()
  .regex(/^(?:default|ws_[a-f0-9]{24})$/)
  .optional()
  .describe("Workspace id. Defaults to the deployment's default workspace.");

/** list_rooms reads only rooms where the verified MCP identity is an active member. */
export const listRoomsInputSchema = z.object({
  workspaceId: workspaceIdField,
});
export type ListRoomsInput = z.infer<typeof listRoomsInputSchema>;

/** read_messages reads a bounded latest page from one membership-visible room. */
export const readMessagesInputSchema = z.object({
  roomId: z.string().min(1).max(80).describe("Collaboration room id, for example room_…, chn_…, or dm_…"),
  workspaceId: workspaceIdField,
  limit: z.number().int().min(1).max(100).optional().describe("Maximum latest messages to return, oldest-to-newest within the page. Defaults to 50."),
});
export type ReadMessagesInput = z.infer<typeof readMessagesInputSchema>;

/** The canonical credential-free dashboard link for a human approval decision. */
export function approvalLinkFor(approvalId: string): string {
  return `/links/approvals/${encodeURIComponent(approvalId)}`;
}

/** cancel_run and archive_run acknowledge the mutation only; run detail requires runs:read. */
export type RunMutationResult = {
  ok: true;
  runId: string;
};

/** queue_run returns an approval pointer, never a started run. */
export interface QueueRunResult {
  status: "pending_approval";
  approvalId: string;
  /** The run is minted as `agent-tool:<approvalId>` on approval. */
  runId: string;
  /** Credential-free relative dashboard link where a human decides the approval. */
  approvalLink?: string;
  note: string;
}
