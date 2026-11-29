import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { buildLocalRunEnvelope, LOCAL_RUNTIME_FLAG, type LocalRunResult } from "@shiba/shared";
import worker from "../src/index.js";
import { LocalDispatch } from "../src/local-dispatch.js";
import { DUMMY_PROVIDER_KEY } from "../src/provider-gateway.js";
import {
  canonicalAgentHostRequest,
  canonicalEnrollmentProof,
  issueAgentHostCredential,
  issueAgentHostPairingCode,
  sha256Hex,
  verifyAgentHostCredential,
  verifyAgentHostPairingCode,
  verifyEd25519,
} from "../src/agent-host-crypto.js";

vi.mock("@cloudflare/sandbox", () => ({
  ContainerProxy: class {},
  Sandbox: class {},
  proxyToSandbox: async () => null,
  getSandbox: () => ({ destroy: async () => {} }),
}));
vi.mock("agents/routing", () => ({ getAgentByName: vi.fn(), routeAgentRequest: async () => null }));
vi.mock("@cloudflare/think", () => ({ Think: class {} }));
vi.mock("agents/agent-tools", () => ({ agentTool: () => ({ execute: vi.fn() }) }));
vi.mock("../src/agents/opencode-agent.js", () => ({ OpenCodeAgent: class {} }));
vi.mock("agents/mcp", () => ({ createMcpHandler: () => ({ fetch: async () => new Response(null), notify: {} }) }));

const SECRET = "agent-host-test-signing-secret-32chars";
const b64u = (bytes: ArrayBuffer | Uint8Array) => Buffer.from(bytes as never).toString("base64url");

async function deviceKey() {
  const pair = await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]) as unknown as CryptoKeyPair;
  return {
    pair,
    publicKey: b64u(await webcrypto.subtle.exportKey("spki", pair.publicKey)),
    async sign(message: string) {
      return b64u(await webcrypto.subtle.sign({ name: "Ed25519" }, pair.privateKey, new TextEncoder().encode(message)));
    },
  };
}

function makeHarness() {
  const map = new Map<string, unknown>();
  let queue = Promise.resolve();
  type FixtureStorage = {
    get: <T>(key: string) => Promise<T | undefined>;
    put: (key: string, value: unknown) => Promise<void>;
    delete: (key: string) => Promise<void>;
    list: <T>(opts: { prefix: string }) => Promise<Map<string, T>>;
    transaction: <T>(operation: (tx: FixtureStorage) => Promise<T>) => Promise<T>;
  };
  const storage: FixtureStorage = {
    get: async <T>(key: string) => map.get(key) as T | undefined,
    put: async (key: string, value: unknown) => void map.set(key, value),
    delete: async (key: string) => void map.delete(key),
    list: async <T>(opts: { prefix: string }) => new Map([...map.entries()].filter(([key]) => key.startsWith(opts.prefix))) as Map<string, T>,
    transaction<T>(operation: (tx: FixtureStorage) => Promise<T>): Promise<T> {
      const pending = queue.then(() => operation(storage));
      queue = pending.then(() => {}, () => {});
      return pending;
    },
  };
  const obj = new LocalDispatch({ storage, waitUntil: () => {} } as never, { PAIRING_SECRET: SECRET } as never);
  const env = {
    CodingOrchestrator: {} as never,
    LocalDispatch: { idFromName: (name: string) => name, get: () => ({ fetch: (request: Request) => obj.fetch(request) }) },
    [LOCAL_RUNTIME_FLAG]: "1",
    PAIRING_SECRET: SECRET,
  } as never;
  const call = (path: string, init: { method?: string; body?: unknown; headers?: Record<string, string>; rawBody?: string } = {}) => {
    const body = init.rawBody ?? (init.body !== undefined ? JSON.stringify(init.body) : undefined);
    return worker.fetch(new Request(`https://localhost${path}`, {
      method: init.method ?? (body === undefined ? "GET" : "POST"),
      headers: { "content-type": "application/json", ...init.headers },
      ...(body !== undefined ? { body } : {}),
    }), env);
  };
  return { call, env, obj, map };
}

async function signedCall(
  harness: ReturnType<typeof makeHarness>,
  key: Awaited<ReturnType<typeof deviceKey>>,
  hostId: string,
  credential: string,
  path: string,
  payload: Record<string, unknown>,
) {
  const rawBody = JSON.stringify(payload);
  const claims = JSON.parse(Buffer.from(credential.split(".")[1] ?? "", "base64url").toString("utf8")) as { credentialId: string };
  const timestamp = String(Date.now());
  const nonce = crypto.randomUUID();
  const signature = await key.sign(canonicalAgentHostRequest({
    method: "POST",
    path,
    timestamp,
    nonce,
    bodySha256: await sha256Hex(rawBody),
    credentialId: claims.credentialId,
  }));
  return harness.call(path, {
    rawBody,
    headers: {
      "X-Shiba-Agent-Host-Credential": credential,
      "X-Shiba-Agent-Host-Id": hostId,
      "X-Shiba-Agent-Host-Timestamp": timestamp,
      "X-Shiba-Agent-Host-Nonce": nonce,
      "X-Shiba-Agent-Host-Signature": signature,
    },
  });
}

const RESULT: LocalRunResult = {
  status: "completed",
  exitCode: 0,
  summary: "done",
  stderrTail: "",
  changedFiles: ["a.ts"],
  diff: "diff --git a/a.ts b/a.ts\n",
  files: [{ path: "a.ts", content: "x", encoding: "utf8" }],
  signals: [],
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(1_800_000_000_000);
});
afterEach(() => vi.useRealTimers());

describe("agent host cryptography", () => {
  it("issues single-use pairing code material and 15-minute credentials", async () => {
    const pairing = await issueAgentHostPairingCode(SECRET, "owner@example.com", 10 * 60 * 1000);
    expect(await verifyAgentHostPairingCode(SECRET, pairing.code)).toMatchObject({ ownerId: "owner@example.com", nonce: pairing.claims.nonce });
    expect(await verifyAgentHostPairingCode("wrong-secret", pairing.code)).toBeNull();
    expect(await verifyAgentHostPairingCode(SECRET, `${pairing.code}x`)).toBeNull();

    const key = await deviceKey();
    const proof = canonicalEnrollmentProof("ah_0123456789abcdef0123456789abcdef", "challenge", "1768000000000", "nonce-0123456789ab");
    expect(await verifyEd25519(key.publicKey, proof, await key.sign(proof))).toBe(true);
    expect(await verifyEd25519(key.publicKey, `${proof}x`, await key.sign(proof))).toBe(false);

    const grant = { version: 1 as const, mode: "selected_roots" as const, roots: ["/tmp/shiba"], approvedAt: Date.now(), approvedBy: "owner@example.com" };
    const issued = await issueAgentHostCredential(SECRET, { hostId: "ah_0123456789abcdef0123456789abcdef", ownerId: "owner@example.com", keyFingerprint: "a".repeat(32), grant });
    expect(issued.claims.expiresAt - issued.claims.issuedAt).toBe(15 * 60 * 1000);
    expect(await verifyAgentHostCredential(SECRET, issued.token)).toMatchObject({ credentialId: issued.claims.credentialId });
    expect(await verifyAgentHostCredential("wrong-secret", issued.token)).toBeNull();
    vi.setSystemTime(issued.claims.expiresAt + 1);
    expect(await verifyAgentHostCredential(SECRET, issued.token)).toBeNull();
  });
});

describe("agent host control plane and delivery", () => {
  async function enrollApproveAndCredential(owner?: string) {
    const harness = makeHarness();
    const key = await deviceKey();
    const authHeaders = owner === undefined ? undefined : { "CF-Access-Authenticated-User-Email": owner };
    const minted = await harness.call("/api/agent-hosts/pairing-codes", { method: "POST", ...(authHeaders ? { headers: authHeaders } : {}) });
    expect(minted.status).toBe(200);
    const { pairingCode } = await minted.json() as { pairingCode: string };
    const enrollmentBody = {
      version: 1,
      pairingCode,
      hostname: "mac",
      platform: "darwin-arm64",
      hostVersion: "0.1.0",
      publicKey: key.publicKey,
      capabilities: { harnesses: ["opencode"], maxConcurrentRuns: 1 as const },
    };
    const enrolledResponse = await harness.call("/api/agent-host/enroll", { body: enrollmentBody });
    expect(enrolledResponse.status).toBe(200);
    const enrolled = await enrolledResponse.json() as { hostId: string; verificationPhrase: string; proofChallenge: string };
    expect(enrolled.verificationPhrase).toMatch(/^[a-z]+-[a-z]+-[a-z]+$/);
    const replay = await harness.call("/api/agent-host/enroll", { body: enrollmentBody });
    expect(replay.status).toBe(409);

    const approve = await harness.call(`/api/agent-hosts/${enrolled.hostId}/approve`, {
      body: { verificationPhrase: enrolled.verificationPhrase, roots: ["/tmp/shiba-agent-host"] },
      ...(authHeaders ? { headers: authHeaders } : {}),
    });
    expect(approve.status).toBe(200);
    const proofTimestamp = String(Date.now());
    const proofNonce = crypto.randomUUID();
    const credentialRequestBody = {
      version: 1,
      hostId: enrolled.hostId,
      proofChallenge: enrolled.proofChallenge,
      timestamp: proofTimestamp,
      nonce: proofNonce,
      signature: await key.sign(canonicalEnrollmentProof(enrolled.hostId, enrolled.proofChallenge, proofTimestamp, proofNonce)),
    };
    const credentialResponse = await harness.call("/api/agent-host/credentials", { body: credentialRequestBody });
    expect(credentialResponse.status).toBe(200);
    const replayedProof = await harness.call("/api/agent-host/credentials", { body: credentialRequestBody });
    expect(replayedProof.status).toBe(401);
    const credential = await credentialResponse.json() as { credential: string; expiresAt: number; folderGrant: { roots: string[] } };
    expect(credential.expiresAt - Date.now()).toBe(15 * 60 * 1000);
    expect(credential.folderGrant.roots).toEqual(["/tmp/shiba-agent-host"]);
    return { harness, key, enrolled, credential: credential.credential };
  }

  it("pairs once, approves with the phrase, heartbeats, delivers one run once, and settles once", async () => {
    const { harness, key, enrolled, credential } = await enrollApproveAndCredential();
    const heartbeat = await signedCall(harness, key, enrolled.hostId, credential, "/api/agent-host/heartbeat", {});
    expect(heartbeat.status).toBe(200);
    const fleet = await harness.call("/api/computers");
    expect((await fleet.json() as { computers: Array<{ machineId: string; status: string }> }).computers).toContainEqual(expect.objectContaining({ machineId: enrolled.hostId, status: "idle" }));

    const envelope = buildLocalRunEnvelope({
      input: { sandboxId: "sb-agent-host", repoUrl: "https://github.com/o/r", baseBranch: "main", task: "t" },
      harnessName: "opencode",
      workdir: "/workspace/sb-agent-host",
      configFiles: [],
      setupCommands: [],
      argv: ["opencode", "run"],
      env: {},
      dummyKey: DUMMY_PROVIDER_KEY,
      execAllowlist: [["npm", "test"]],
      setupAllowlist: [["mkdir"]],
      deadlineAt: Date.now() + 60_000,
    });
    const dispatch = await harness.obj.fetch(new Request("https://local-dispatch/dispatch", {
      method: "POST",
      body: JSON.stringify({ envelope, targetMachineId: enrolled.hostId, dashboardOwnerId: "default" }),
    }));
    expect(dispatch.status).toBe(200);

    const first = await signedCall(harness, key, enrolled.hostId, credential, "/api/agent-host/poll", { waitMs: 0 });
    expect(first.status).toBe(200);
    const delivered = await first.json() as { command: { commandId: string; leaseId: string; input: { envelope: { sandboxId: string } } } | null };
    expect(delivered.command?.input.envelope.sandboxId).toBe("sb-agent-host");
    const second = await signedCall(harness, key, enrolled.hostId, credential, "/api/agent-host/poll", { waitMs: 0 });
    expect((await second.json() as { command: unknown }).command).toBeNull();

    if (!delivered.command) throw new Error("expected one delivered command");
    const command = delivered.command;
    const ackBody = { leaseId: command.leaseId, result: { status: "completed" as const, runResult: RESULT } };
    const ack = await signedCall(harness, key, enrolled.hostId, credential, `/api/agent-host/ack/${command.commandId}`, ackBody);
    expect(ack.status).toBe(200);
    const replay = await signedCall(harness, key, enrolled.hostId, credential, `/api/agent-host/ack/${command.commandId}`, ackBody);
    expect(replay.status).toBe(200);
    const status = await harness.obj.fetch(new Request("https://local-dispatch/status?sandboxId=sb-agent-host"));
    expect(await status.json()).toMatchObject({ status: "settled", result: { summary: "done" } });
  });


  it("isolates owner administration and makes fleet revocation authoritative", async () => {
    const ownerA = "owner-a@example.com";
    const ownerB = "owner-b@example.com";
    const { harness, key, enrolled, credential } = await enrollApproveAndCredential(ownerA);
    const headersA = { "CF-Access-Authenticated-User-Email": ownerA };
    const headersB = { "CF-Access-Authenticated-User-Email": ownerB };
    const listA = await harness.call("/api/agent-hosts", { headers: headersA });
    const listB = await harness.call("/api/agent-hosts", { headers: headersB });
    expect((await listA.json() as { hosts: unknown[] }).hosts).toHaveLength(1);
    expect((await listB.json() as { hosts: unknown[] }).hosts).toHaveLength(0);
    expect((await harness.call(`/api/agent-hosts/${enrolled.hostId}/revoke`, { method: "POST", headers: headersB })).status).toBe(404);
    expect((await signedCall(harness, key, enrolled.hostId, credential, "/api/agent-host/heartbeat", {})).status).toBe(200);
    expect((await harness.call("/api/computers/revoke", { body: { machineId: enrolled.hostId }, headers: headersA })).status).toBe(200);
    expect((await signedCall(harness, key, enrolled.hostId, credential, "/api/agent-host/heartbeat", {})).status).toBe(403);
  });

  it("rotates credentials, retires the old credential, and disconnects on revoke", async () => {
    const { harness, key, enrolled, credential } = await enrollApproveAndCredential();
    expect((await signedCall(harness, key, enrolled.hostId, credential, "/api/agent-host/heartbeat", {})).status).toBe(200);
    const refreshedResponse = await signedCall(harness, key, enrolled.hostId, credential, "/api/agent-host/credentials/refresh", {});
    expect(refreshedResponse.status).toBe(200);
    const refreshed = await refreshedResponse.json() as { credential: string; credentialId: string };
    expect(refreshed.credential).not.toBe(credential);
    expect((await signedCall(harness, key, enrolled.hostId, credential, "/api/agent-host/heartbeat", {})).status).toBe(401);
    const ambiguousRetry = await signedCall(harness, key, enrolled.hostId, credential, "/api/agent-host/credentials/refresh", {});
    expect(ambiguousRetry.status).toBe(200);
    expect((await ambiguousRetry.json() as { credential: string }).credential).toBe(refreshed.credential);
    expect((await signedCall(harness, key, enrolled.hostId, refreshed.credential, "/api/agent-host/heartbeat", {})).status).toBe(200);
    const revoke = await harness.call(`/api/agent-hosts/${enrolled.hostId}/revoke`, { method: "POST" });
    expect(revoke.status).toBe(200);
    expect((await signedCall(harness, key, enrolled.hostId, refreshed.credential, "/api/agent-host/heartbeat", {})).status).toBe(403);
  });

  it("rejects a forged request signature and refuses approval with the wrong phrase", async () => {
    const { harness, key, enrolled, credential } = await enrollApproveAndCredential();
    const heartbeat = await signedCall(harness, key, enrolled.hostId, credential, "/api/agent-host/heartbeat", {});
    expect(heartbeat.status).toBe(200);
    const rawBody = JSON.stringify({ waitMs: 0 });
    const claims = JSON.parse(Buffer.from(credential.split(".")[1] ?? "", "base64url").toString("utf8")) as { credentialId: string };
    const timestamp = String(Date.now());
    const nonce = crypto.randomUUID();
    const goodMessage = canonicalAgentHostRequest({ method: "POST", path: "/api/agent-host/poll", timestamp, nonce, bodySha256: await sha256Hex("{}"), credentialId: claims.credentialId });
    const tamperedSignature = await key.sign(goodMessage);
    const tampered = await harness.call("/api/agent-host/poll", {
      rawBody,
      headers: {
        "X-Shiba-Agent-Host-Credential": credential,
        "X-Shiba-Agent-Host-Id": enrolled.hostId,
        "X-Shiba-Agent-Host-Timestamp": timestamp,
        "X-Shiba-Agent-Host-Nonce": nonce,
        "X-Shiba-Agent-Host-Signature": tamperedSignature,
      },
    });
    expect(tampered.status).toBe(401);

    const other = makeHarness();
    const minted = await other.call("/api/agent-hosts/pairing-codes", { method: "POST" });
    const { pairingCode } = await minted.json() as { pairingCode: string };
    const otherKey = await deviceKey();
    const enrolledOther = await (await other.call("/api/agent-host/enroll", { body: {
      version: 1,
      pairingCode,
      hostname: "mac",
      platform: "darwin-arm64",
      hostVersion: "0.1.0",
      publicKey: otherKey.publicKey,
      capabilities: { harnesses: ["opencode"] },
    } })).json() as { hostId: string };
    const wrong = await other.call(`/api/agent-hosts/${enrolledOther.hostId}/approve`, { body: { verificationPhrase: "wrong-wrong-wrong", roots: ["/tmp/x"] } });
    expect(wrong.status).toBe(409);
  });
});
