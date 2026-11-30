import assert from "node:assert/strict";
import test from "node:test";
import {
  assertArtifactSupported,
  artifactProviderFromEnv,
  MissingArtifactProvider,
  unsupportedArtifactCapabilities,
  validateArtifact,
} from "../src/artifact.ts";
import { ManualPrerequisiteError } from "../src/errors.ts";
import { makeArtifact } from "./helpers.ts";

test("valid digest-pinned artifact validates and reports no unsupported capabilities", async () => {
  const artifact = await validateArtifact(await makeArtifact());
  assert.equal(artifact.schemaVersion, 1);
  assert.equal(artifact.locked.modules.length, 1);
  assert.equal(artifact.open.modules.length, 1);
  assert.deepEqual(unsupportedArtifactCapabilities(artifact), []);
  assert.doesNotThrow(() => assertArtifactSupported(artifact));
});

test("module digest mismatch fails closed", async () => {
  const input = await makeArtifact();
  input.open.modules[0]!.bytes[0]! ^= 1;
  await assert.rejects(
    () => validateArtifact(input),
    (error: unknown) =>
      error instanceof Error && error.message.includes("sha256 digest did not match"),
  );
});

test("duplicate module names and unsafe module paths fail validation", async () => {
  const duplicate = await makeArtifact();
  duplicate.open.modules.push({ ...duplicate.open.modules[0]! });
  await assert.rejects(() => validateArtifact(duplicate), /duplicated/u);

  const unsafe = await makeArtifact();
  unsafe.open.modules[0]!.name = "../escape.js";
  await assert.rejects(() => validateArtifact(unsafe), /safe relative module name/u);
});

for (const [label, requirements] of [
  ["containers", { containers: [{ name: "sandbox" }] }],
  ["static asset JWT or retained assets", { assetsJwt: true }],
  ["queue consumers", { queueConsumers: [{ queue: "ingest" }] }],
  ["workflows", { workflows: [{ name: "lane" }] }],
] as const) {
  test(`uncertain ${label} requirements fail closed with manual prerequisites`, async () => {
    const artifact = await validateArtifact(await makeArtifact({ requirements }));
    assert.throws(
      () => assertArtifactSupported(artifact),
      (error: unknown) =>
        error instanceof ManualPrerequisiteError &&
        error.code === "manual_prerequisite" &&
        error.manualSteps.length > 0 &&
        error.message.length > 0,
    );
  });
}

test("embedded secret bindings and secret-looking plain vars are refused", async () => {
  const withSecretBinding = await validateArtifact(
    await makeArtifact({
      openBindings: [{ type: "secret_text", name: "API_TOKEN", text: "must-not-install" }],
    }),
  );
  assert.throws(() => assertArtifactSupported(withSecretBinding), ManualPrerequisiteError);

  const withSecretVar = await validateArtifact(
    await makeArtifact({
      openVars: { OPENAI_API_KEY: "must-not-install" },
    }),
  );
  assert.throws(() => assertArtifactSupported(withSecretVar), ManualPrerequisiteError);
});

test("missing artifact provider fails closed before cloud mutation", async () => {
  const provider = artifactProviderFromEnv({});
  assert.equal(provider instanceof MissingArtifactProvider, true);
  await assert.rejects(
    () => provider.loadArtifact(),
    (error: unknown) =>
      error instanceof ManualPrerequisiteError &&
      error.message.includes("No installer artifact provider") &&
      error.manualSteps.some((step) => step.includes("INSTALLER_ARTIFACT_MANIFEST_URL")),
  );
});

test("HTTP artifact provider rejects embedded credentials and redirect-only modules", async () => {
  assert.throws(
    () =>
      artifactProviderFromEnv({
        INSTALLER_ARTIFACT_MANIFEST_URL: "http://example.com/artifact.json",
      }),
    /HTTPS/u,
  );
  assert.throws(
    () =>
      artifactProviderFromEnv({
        INSTALLER_ARTIFACT_MANIFEST_URL: "https://user:pass@example.com/artifact.json",
      }),
    /embedded credentials/u,
  );
});

test("unknown requirement keys are treated as unsupported rather than ignored", async () => {
  const artifact = await validateArtifact(
    await makeArtifact({ requirements: { hyperdrive: [{ binding: "DB" }] } }),
  );
  assert.throws(
    () => assertArtifactSupported(artifact),
    (error: unknown) =>
      error instanceof ManualPrerequisiteError &&
      error.message.includes("unrecognized requirement 'hyperdrive'"),
  );
});

test("malformed requirements and secret names fail artifact validation closed", async () => {
  const malformedRequirements = await makeArtifact();
  malformedRequirements.requirements = "yes" as unknown as Record<string, unknown>;
  await assert.rejects(
    () => validateArtifact(malformedRequirements),
    /requirements must be an object/u,
  );
  const malformedSecrets = await makeArtifact();
  (malformedSecrets as { secretNames: unknown }).secretNames = ["lowercase"];
  await assert.rejects(() => validateArtifact(malformedSecrets), /uppercase binding identifier/u);
});

test("artifacts without an AI Gateway requirement fail validation before upload", async () => {
  const input = await makeArtifact();
  delete (input.resources as Record<string, unknown>).aiGateway;
  await assert.rejects(() => validateArtifact(input), /resources\.aiGateway is required/u);
});

test("HTTP artifact provider decodes pinned modules without following redirects", async () => {
  const source = await makeArtifact();
  const manifest = structuredClone(source) as Record<string, any>;
  for (const phase of ["locked", "open"] as const) {
    manifest[phase].modules = manifest[phase].modules.map((module: any) => ({
      name: module.name,
      contentType: module.contentType,
      sha256: module.sha256,
      contentBase64: Buffer.from(module.bytes).toString("base64"),
    }));
  }
  const responses: string[] = [];
  const fetchImpl = async (input: RequestInfo | URL): Promise<Response> => {
    responses.push(String(input));
    return new Response(JSON.stringify(manifest), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  const provider = artifactProviderFromEnv(
    { INSTALLER_ARTIFACT_MANIFEST_URL: "https://artifacts.example.com/manifest.json" },
    fetchImpl as typeof fetch,
  );
  const artifact = await validateArtifact(await provider.loadArtifact());
  assert.equal(artifact.open.modules[0]?.sha256, source.open.modules[0]?.sha256);
  assert.deepEqual(responses, ["https://artifacts.example.com/manifest.json"]);

  const redirectFetch = async (): Promise<Response> =>
    new Response(null, { status: 302, headers: { location: "https://evil.example.com/manifest" } });
  const redirectProvider = artifactProviderFromEnv(
    { INSTALLER_ARTIFACT_MANIFEST_URL: "https://artifacts.example.com/manifest.json" },
    redirectFetch as typeof fetch,
  );
  await assert.rejects(() => redirectProvider.loadArtifact(), /redirect/u);
});

test("HTTP artifact provider refuses module hosts outside the exact allowlist", async () => {
  const source = await makeArtifact();
  const manifest = structuredClone(source) as Record<string, any>;
  manifest.open.modules = manifest.open.modules.map((module: any) => ({
    name: module.name,
    contentType: module.contentType,
    sha256: module.sha256,
    url: "https://evil.example.com/index.js",
  }));
  const fetchImpl = async (): Promise<Response> =>
    new Response(JSON.stringify(manifest), { status: 200 });
  const provider = artifactProviderFromEnv(
    { INSTALLER_ARTIFACT_MANIFEST_URL: "https://artifacts.example.com/manifest.json" },
    fetchImpl as typeof fetch,
  );
  await assert.rejects(() => provider.loadArtifact(), /allowlist/u);
});

test("artifacts cannot request an unauthenticated AI Gateway", async () => {
  const input = await makeArtifact();
  (input.resources.aiGateway as Record<string, unknown>).authentication = false;
  await assert.rejects(() => validateArtifact(input), /unauthenticated gateways are refused/u);
});
