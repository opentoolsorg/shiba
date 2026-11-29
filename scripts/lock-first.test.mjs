import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import {
  LOCK_FIRST_PHASES,
  LOCK_FIRST_STATE_REL,
  assertLockFirstEligible,
  internalHealthUrl,
  lockFirstChildArgs,
  lockFirstStatePath,
  markLockFirstStep,
  pendingLockFirstWork,
  readLockFirstState,
  validateDeployPhase,
  verifyInternalHealth,
  writeLockFirstState,
} from "./lock-first-lib.mjs";

test("deploy phases default to open and reject unknown phases", () => {
  assert.equal(validateDeployPhase(undefined), "open");
  assert.equal(validateDeployPhase("locked"), "locked");
  assert.throws(() => validateDeployPhase("unlock"), /SHIBA_DEPLOY_PHASE/);
});

test("lock-first eligibility is explicit and fails closed for upstream production", () => {
  const env = {
    SHIBA_SELF_HOST: "1",
    WORKER_HOSTNAME: "shiba-ai-coworker.example.workers.dev",
    ACCESS_EMAILS: "owner@example.com",
  };
  assert.doesNotThrow(() => assertLockFirstEligible({ stage: "live", operation: "deploy", env }));
  assert.throws(() => assertLockFirstEligible({ stage: "live", operation: "deploy", env: { ...env, WORKER_HOSTNAME: "app.tryshiba.dev" } }), /canonical upstream production/);
  assert.throws(() => assertLockFirstEligible({ stage: "live", operation: "deploy", env: { ...env, SHIBA_SELF_HOST: "" } }), /SHIBA_SELF_HOST/);
  assert.throws(() => assertLockFirstEligible({ stage: "live", operation: "plan", env }), /deploy operation/);
  assert.throws(() => assertLockFirstEligible({ stage: "dogfood", operation: "deploy", env }), /live install/);
  assert.throws(() => assertLockFirstEligible({ stage: "live", operation: "deploy", env: { ...env, ACCESS_EMAILS: "" } }), /ACCESS_EMAILS/);
  assert.throws(() => assertLockFirstEligible({ stage: "live", operation: "deploy", env: { ...env, SHIBA_DEPLOY_PHASE: "locked" } }), /do not set/);
});

test("child deploys forward every argument except lock-first and skip the already-built assets", () => {
  assert.deepEqual(lockFirstChildArgs(["--stage=prod", "--lock-first"]), ["--stage=prod", "--skip-build"]);
  assert.deepEqual(lockFirstChildArgs(["--stage=prod", "--skip-build", "--lock-first"]), ["--stage=prod", "--skip-build"]);
});

test("lock-first state resumes at the first incomplete step and records metadata only", () => {
  const root = mkdtempSync(join(tmpdir(), "shiba-lock-first-"));
  try {
    const context = { stage: "live", host: "shiba.example.com" };
    assert.equal(lockFirstStatePath(root), join(root, LOCK_FIRST_STATE_REL));
    assert.deepEqual(pendingLockFirstWork(null, context), { deployPhases: [...LOCK_FIRST_PHASES], wake: true });

    let state = markLockFirstStep(null, "locked", context);
    writeLockFirstState(root, state);
    state = readLockFirstState(root);
    assert.deepEqual(pendingLockFirstWork(state, context), { deployPhases: ["access", "open"], wake: true });
    state = markLockFirstStep(state, "access", context);
    state = markLockFirstStep(state, "open", context);
    assert.deepEqual(pendingLockFirstWork(state, context), { deployPhases: [], wake: true });
    state = markLockFirstStep(state, "wake", context);
    assert.deepEqual(pendingLockFirstWork(state, context), { deployPhases: [], wake: false });

    const written = JSON.parse(readFileSync(join(root, LOCK_FIRST_STATE_REL), "utf8"));
    assert.equal(typeof written.completed.locked, "string");
    assert.equal(Object.keys(written).sort().join(","), "completed,host,stage,updatedAt,version");

    const renamed = pendingLockFirstWork(state, { stage: "live", host: "other.example.com" });
    assert.deepEqual(renamed, { deployPhases: [...LOCK_FIRST_PHASES], wake: true });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("corrupt install state fails closed instead of locking a live deployment again", () => {
  const root = mkdtempSync(join(tmpdir(), "shiba-lock-first-corrupt-"));
  try {
    mkdirSync(dirname(lockFirstStatePath(root)), { recursive: true });
    writeFileSync(lockFirstStatePath(root), "not json");
    assert.throws(() => readLockFirstState(root), /cannot parse/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("health URL accepts only lowercase DNS hostnames", () => {
  assert.equal(internalHealthUrl("shiba.example.com"), "https://shiba.example.com/internal/health");
  assert.throws(() => internalHealthUrl("https://shiba.example.com"), /lowercase DNS/);
  assert.throws(() => internalHealthUrl("Bad.Example.com"), /lowercase DNS/);
});

test("internal health verification retries until the exact ok payload is live", async () => {
  let calls = 0;
  const result = await verifyInternalHealth({
    host: "shiba.example.com",
    attempts: 3,
    delayMs: 0,
    sleep: async () => {},
    fetchImpl: async () => {
      calls++;
      if (calls < 3) return { status: calls === 1 ? 502 : 200, json: async () => ({ ok: false }) };
      return { status: 200, json: async () => ({ ok: true }) };
    },
  });
  assert.deepEqual(result, { url: "https://shiba.example.com/internal/health", attempts: 3 });
});

test("internal health verification does not accept the locked bootstrap Worker", async () => {
  await assert.rejects(
    verifyInternalHealth({
      host: "shiba.example.com",
      attempts: 1,
      fetchImpl: async () => ({
        status: 200,
        headers: { get: (name) => name.toLowerCase() === "x-shiba-bootstrap-lock" ? "1" : null },
        json: async () => ({ ok: true }),
      }),
    }),
    /bootstrap lock is still active/,
  );
});

test("internal health verification reports the last failure", async () => {
  await assert.rejects(
    verifyInternalHealth({
      host: "shiba.example.com",
      attempts: 2,
      delayMs: 0,
      sleep: async () => {},
      fetchImpl: async () => ({ status: 403, json: async () => ({}) }),
    }),
    /HTTP 403/,
  );
});
