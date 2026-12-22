/**
 * One writer per workspace. Every write to one workspace's brain (review actions, stated facts,
 * `brain_remember`, and the write part of a `brain-extract` job) runs through one Durable Object
 * per workspace (`BRAIN_WRITER`, id `idFromName(workspaceId)`), strictly one at a time. Two
 * writes to the same workspace can no longer interleave; writes to different workspaces still
 * run side by side.
 *
 * The object holds no data. Claims stay in D1, so nothing moves and nothing is migrated. It runs
 * the same functions the inline path runs and returns the same result. The group locks in
 * `brain-store.ts` stay as a second guard, for writers that skip the object (the older Worker
 * version during a rollout, the inline extraction fallbacks).
 *
 * Without the binding (tests, a self-hosted install without it) `runBrainWrite` runs the write
 * inline, exactly as before.
 *
 * Access checks stay with the caller. The route resolves the actor and the workspace and checks
 * the role; the op carries only that actor and those ids, and the object re-reads access as that
 * actor (`BrainReader`). The object never widens access.
 *
 * Heavy modules load on first use, so this file adds nothing to Worker startup.
 */
import {
  type BrainCorrection,
  type BrainExtractedClaim,
  type BrainExtractMessage,
  brainCorrectionSchema,
  brainRememberToolArgsSchema,
} from "@shiba/shared";
import { DurableObject } from "cloudflare:workers";
import type { Env } from "../env.js";
import type { BrainExtractionResult } from "./brain-ingest.js";

/** One model answer, read before the write: the hash of the source label and text it read. */
interface BrainExtractedPart {
  key: string;
  claims: BrainExtractedClaim[];
}

/** A write, as plain JSON. The workspace travels beside it and names the object. */
export type BrainWriteOp =
  | { kind: "correction"; actor: string; correction: BrainCorrection }
  | { kind: "remember"; actor: string; fact: unknown }
  | { kind: "extraction"; message: BrainExtractMessage; parts: BrainExtractedPart[] };

const WRITE_URL = "https://brain-writer.internal/write";

const jsonResponse = (body: unknown) =>
  Response.json(body, { headers: { "Cache-Control": "private, no-store" } });

async function partKey(label: string, text: string): Promise<string> {
  const { claimTextHash } = await import("./brain-store.js");
  return claimTextHash(`${label}\u0000${text}`);
}

/**
 * Run one write here and now. Both paths end here: the object calls it inside its queue, and
 * `runBrainWrite` calls it directly when there is no object.
 */
async function executeBrainWrite(
  env: Env,
  workspaceId: string,
  op: BrainWriteOp,
): Promise<Response> {
  switch (op.kind) {
    case "correction": {
      const [{ applyCorrection }, { BrainReader }] = await Promise.all([
        import("./brain-routes.js"),
        import("./brain-read.js"),
      ]);
      const correction = brainCorrectionSchema.parse(op.correction);
      return applyCorrection(
        env,
        new BrainReader(env, op.actor, workspaceId),
        op.actor,
        correction,
      );
    }
    case "remember": {
      const { rememberBrainFact } = await import("./brain-tool.js");
      return jsonResponse(await rememberBrainFact(env, op.actor, workspaceId, op.fact));
    }
    case "extraction": {
      if (op.message.workspaceId !== workspaceId)
        throw new Error("Brain write workspace mismatch.");
      const [{ runBrainExtraction }, { extractBrainClaims }] = await Promise.all([
        import("./brain-ingest.js"),
        import("./brain-extract.js"),
      ]);
      const read = new Map(op.parts.map((part) => [part.key, part.claims]));
      // The model answers were read before the write. A part whose text changed since then
      // (an edited room message, a renamed file) is read again here, so the result is the same.
      // A part whose text changed since the model read it is not read again here, because a model
      // call inside the queue would hold every other write of this workspace. The job fails and
      // the queue retries it, so the model reads the new text first.
      const replay: typeof extractBrainClaims = async (_extractEnv, label, text) => {
        const claims = read.get(await partKey(label, text));
        if (!claims) throw new Error("Brain source changed while it was read; retry the job.");
        return claims;
      };
      void extractBrainClaims;
      return jsonResponse(await runBrainExtraction(env, op.message, replay));
    }
  }
}

/** Run a write through the workspace's writer, or inline when the binding is missing. */
export async function runBrainWrite(
  env: Env,
  workspaceId: string,
  op: BrainWriteOp,
): Promise<Response> {
  const namespace = env.BRAIN_WRITER;
  if (!namespace) return executeBrainWrite(env, workspaceId, op);
  const stub = namespace.get(namespace.idFromName(workspaceId));
  return stub.fetch(WRITE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workspaceId, op }),
  });
}

/** `brain_remember` through the writer. Same answer as `rememberBrainFact`. */
export async function runBrainRemember(
  env: Env,
  userId: string,
  workspaceId: string,
  args: unknown,
): Promise<Record<string, unknown>> {
  const fact = brainRememberToolArgsSchema.parse(args);
  const response = await runBrainWrite(env, workspaceId, { kind: "remember", actor: userId, fact });
  return response.json<Record<string, unknown>>();
}

/**
 * A `brain-extract` job through the writer. The model call is slow, so it runs first, outside
 * the queue; only the writes wait their turn. Without the binding this is `runBrainExtraction`.
 */
export async function runBrainExtractionWrite(
  env: Env,
  message: BrainExtractMessage,
): Promise<BrainExtractionResult> {
  const ingest = await import("./brain-ingest.js");
  if (!env.BRAIN_WRITER) return ingest.runBrainExtraction(env, message);
  const parts: BrainExtractedPart[] = [];
  const source = !(await ingest.companyBrainOnFor(env, message.workspaceId))
    ? null
    : message.sourceKind === "room"
      ? await ingest.roomSourceText(env, message)
      : await ingest.knowledgeSourceText(env, message);
  if (source) {
    const { extractBrainClaims } = await import("./brain-extract.js");
    // The same parts `runBrainExtraction` reads.
    const texts = message.sourceKind === "room" ? ingest.roomTextParts(source.text) : [source.text];
    for (const text of texts)
      parts.push({
        key: await partKey(source.label, text),
        claims: await extractBrainClaims(env, source.label, text),
      });
  }
  const response = await runBrainWrite(env, message.workspaceId, {
    kind: "extraction",
    message,
    parts,
  });
  // A failed write must fail the job, so the queue retries it instead of dropping it.
  if (!response.ok) throw new Error(`Brain extraction write failed (${response.status}).`);
  return response.json<BrainExtractionResult>();
}

/** How long one write may hold the workspace's queue before the next one starts. */
export const BRAIN_WRITE_SLOT_MS = 30_000;

/** The per-workspace writer. It keeps no state; it only runs writes one at a time. */
export class BrainWriter extends DurableObject<Env> {
  private pending: Promise<unknown> = Promise.resolve();
  /** BRAIN_WRITE_SLOT_MS; a test may shorten it. */
  protected slotMs = BRAIN_WRITE_SLOT_MS;

  /**
   * Each request starts only after the one before it has finished, failed or not, or has run for
   * BRAIN_WRITE_SLOT_MS. A write that hangs (a stuck embedding call) then no longer holds every
   * other write of the workspace; it keeps running, and the group locks still guard the overlap.
   * The slot starts when the write starts, so time spent waiting in the queue does not count.
   */
  private serial<T>(execute: () => Promise<T>): Promise<T> {
    const before = this.pending;
    const result = before.then(execute);
    this.pending = before.then(async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        result.catch(() => undefined),
        new Promise((resolve) => { timer = setTimeout(resolve, this.slotMs); }),
      ]);
      clearTimeout(timer);
    });
    return result;
  }

  fetch(request: Request): Promise<Response> {
    return this.serial(async () => {
      if (request.method !== "POST" || new URL(request.url).pathname !== "/write")
        return Response.json({ error: "Not found." }, { status: 404 });
      const { workspaceId, op } = await request.json<{ workspaceId: string; op: BrainWriteOp }>();
      // The object is named by its workspace; a write for another workspace is refused.
      const name = (this.ctx as { id?: { name?: string } }).id?.name;
      if (typeof workspaceId !== "string" || (name !== undefined && name !== workspaceId))
        return Response.json({ error: "Wrong workspace." }, { status: 400 });
      return this.write(workspaceId, op);
    });
  }

  /** One write. A test subclass may wrap it to watch the order. */
  protected write(workspaceId: string, op: BrainWriteOp): Promise<Response> {
    return executeBrainWrite(this.env, workspaceId, op);
  }
}
