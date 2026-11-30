import { base64ToBytes, sha256Hex, type Bytes } from "./crypto.ts";
import { InstallerError, ManualPrerequisiteError, sanitizeErrorText } from "./errors.ts";

export const ARTIFACT_LIMITS = Object.freeze({
  maxManifestBytes: 2 * 1024 * 1024,
  maxModulesPerRevision: 128,
  maxDecodedBytesPerRevision: 32 * 1024 * 1024,
});

export type ArtifactPhase = "locked" | "open";

export interface ArtifactModuleBytes {
  name: string;
  contentType: string;
  sha256: string;
  bytes: Bytes;
}

export interface ArtifactRevision {
  metadata: Record<string, unknown>;
  modules: ArtifactModuleBytes[];
}

export interface ResourceRequirements {
  aiGateway?: {
    key?: string;
    authentication?: boolean;
    collectLogs?: boolean;
    cacheTtl?: number;
    rateLimitingLimit?: number;
    rateLimitingInterval?: number;
  };
  kv?: Array<{ binding: string; key: string }>;
  d1?: Array<{ binding: string; key: string }>;
  r2?: Array<{ binding: string; key: string }>;
  vectorize?: Array<{
    binding: string;
    key: string;
    dimensions: number;
    metric: "cosine" | "euclidean" | "dot-product";
    metadataIndexes?: Array<{ propertyName: string; indexType: "string" | "number" | "boolean" }>;
  }>;
  queues?: Array<{
    binding: string;
    key: string;
    deadLetterKey?: string;
    consumer?: {
      batchSize?: number;
      maxConcurrency?: number | null;
      maxRetries?: number;
      maxWaitTimeMs?: number;
      retryDelay?: number;
    };
  }>;
}

export interface UnsupportedRequirements {
  containers?: unknown[];
  assetsJwt?: boolean;
  keepAssets?: boolean;
  queueConsumers?: unknown[];
  workflows?: unknown[];
  other?: unknown[];
}

export interface InstallerArtifact {
  schemaVersion: 1;
  id: string;
  version: string;
  sha256: string;
  locked: ArtifactRevision;
  open: ArtifactRevision;
  resources: ResourceRequirements;
  requirements: UnsupportedRequirements;
  secretNames: string[];
}

export interface ArtifactProvider {
  description: string;
  loadArtifact(): Promise<unknown>;
}

const moduleNamePattern = /^[A-Za-z0-9_./@-]+$/u;
const allowedModuleTypes = new Set([
  "application/javascript+module",
  "application/javascript",
  "text/javascript",
  "application/wasm",
  "application/octet-stream",
]);
const supportedExtraBindingTypes = new Set([
  "ai",
  "analytics_engine",
  "browser_rendering",
  "durable_object_namespace",
  "service",
  "version_metadata",
]);

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function stableCanonical(value: unknown): string {
  if (value instanceof Uint8Array) return JSON.stringify({ bytes: value.length });
  if (Array.isArray(value)) return `[${value.map((entry) => stableCanonical(entry)).join(",")}]`;
  if (isObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableCanonical(value[key])}`)
      .join(",")}}`;
  }
  if (typeof value === "number" && !Number.isFinite(value)) return "null";
  if (value === undefined) return "null";
  return JSON.stringify(value);
}

function requireString(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim())
    throw new InstallerError("artifact_invalid", `artifact ${label} must be a non-empty string`);
  return value.trim();
}

function validateModule(module: unknown, phase: ArtifactPhase, index: number): ArtifactModuleBytes {
  if (!isObject(module))
    throw new InstallerError(
      "artifact_invalid",
      `artifact ${phase} module ${index + 1} must be an object`,
    );
  const name = requireString(module.name, `${phase} module name`);
  if (
    name === "metadata" ||
    name.length > 160 ||
    name.startsWith("/") ||
    name.includes("..") ||
    !moduleNamePattern.test(name)
  ) {
    throw new InstallerError(
      "artifact_invalid",
      `artifact ${phase} module name '${name}' is not a safe relative module name`,
    );
  }
  const contentType =
    typeof module.contentType === "string" && module.contentType.trim()
      ? module.contentType.trim()
      : "application/javascript+module";
  if (!allowedModuleTypes.has(contentType)) {
    throw new InstallerError(
      "artifact_invalid",
      `artifact module '${name}' uses unsupported content type '${contentType}'`,
    );
  }
  const digest = requireString(module.sha256, `sha256 for module '${name}'`).toLowerCase();
  if (!/^[a-f0-9]{64}$/u.test(digest))
    throw new InstallerError(
      "artifact_invalid",
      `artifact module '${name}' sha256 must be lowercase hex`,
    );
  if (!(module.bytes instanceof Uint8Array))
    throw new InstallerError(
      "artifact_invalid",
      `artifact module '${name}' did not include decoded bytes`,
    );
  return { name, contentType, sha256: digest, bytes: new Uint8Array(module.bytes) };
}

function validateBindingName(value: unknown, label: string): string {
  const binding = requireString(value, label);
  if (!/^[A-Z][A-Z0-9_]{0,63}$/u.test(binding)) {
    throw new InstallerError(
      "artifact_invalid",
      `${label} '${binding}' must be an uppercase binding identifier`,
    );
  }
  return binding;
}

function validateResourceKey(value: unknown, label: string): string {
  const key = requireString(value, label).toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/u.test(key)) {
    throw new InstallerError(
      "artifact_invalid",
      `${label} '${key}' must use lowercase letters, digits and hyphens`,
    );
  }
  return key;
}

function validateResources(input: unknown): ResourceRequirements {
  if (!isObject(input))
    throw new InstallerError("artifact_invalid", "artifact resources must be an object");
  const resources: ResourceRequirements = {};
  if (input.aiGateway === undefined)
    throw new InstallerError(
      "artifact_invalid",
      "artifact resources.aiGateway is required because open uploads bind GATEWAY_ID",
    );
  if (!isObject(input.aiGateway))
    throw new InstallerError("artifact_invalid", "artifact resources.aiGateway must be an object");
  if (input.aiGateway.authentication === false)
    throw new InstallerError(
      "artifact_invalid",
      "artifact resources.aiGateway.authentication must be true; unauthenticated gateways are refused",
    );
  resources.aiGateway = {
    ...(input.aiGateway.key !== undefined
      ? { key: validateResourceKey(input.aiGateway.key, "AI Gateway key") }
      : {}),
    ...(input.aiGateway.authentication !== undefined
      ? { authentication: input.aiGateway.authentication === true }
      : {}),
    ...(input.aiGateway.collectLogs !== undefined
      ? { collectLogs: input.aiGateway.collectLogs === true }
      : {}),
    ...(typeof input.aiGateway.cacheTtl === "number" ? { cacheTtl: input.aiGateway.cacheTtl } : {}),
    ...(typeof input.aiGateway.rateLimitingLimit === "number"
      ? { rateLimitingLimit: input.aiGateway.rateLimitingLimit }
      : {}),
    ...(typeof input.aiGateway.rateLimitingInterval === "number"
      ? { rateLimitingInterval: input.aiGateway.rateLimitingInterval }
      : {}),
  };
  const simple = (field: "kv" | "d1" | "r2") => {
    if (input[field] === undefined) return undefined;
    if (!Array.isArray(input[field]))
      throw new InstallerError("artifact_invalid", `artifact resources.${field} must be an array`);
    return input[field].map((entry, index) => {
      if (!isObject(entry))
        throw new InstallerError(
          "artifact_invalid",
          `artifact resources.${field}[${index}] must be an object`,
        );
      return {
        binding: validateBindingName(entry.binding, `resources.${field}[${index}].binding`),
        key: validateResourceKey(entry.key, `resources.${field}[${index}].key`),
      };
    });
  };
  const kv = simple("kv");
  const d1 = simple("d1");
  const r2 = simple("r2");
  if (kv) resources.kv = kv;
  if (d1) resources.d1 = d1;
  if (r2) resources.r2 = r2;

  if (input.vectorize !== undefined) {
    if (!Array.isArray(input.vectorize))
      throw new InstallerError("artifact_invalid", "artifact resources.vectorize must be an array");
    resources.vectorize = input.vectorize.map((entry, index) => {
      if (!isObject(entry))
        throw new InstallerError(
          "artifact_invalid",
          `artifact resources.vectorize[${index}] must be an object`,
        );
      const dimensions = Number(entry.dimensions);
      if (!Number.isInteger(dimensions) || dimensions < 1 || dimensions > 1536) {
        throw new InstallerError(
          "artifact_invalid",
          `artifact vectorize index ${index + 1} dimensions must be 1..1536`,
        );
      }
      if (
        entry.metric !== "cosine" &&
        entry.metric !== "euclidean" &&
        entry.metric !== "dot-product"
      ) {
        throw new InstallerError(
          "artifact_invalid",
          `artifact vectorize index ${index + 1} metric is unsupported`,
        );
      }
      const metadataIndexes = entry.metadataIndexes === undefined ? [] : entry.metadataIndexes;
      if (!Array.isArray(metadataIndexes))
        throw new InstallerError(
          "artifact_invalid",
          "artifact vectorize metadataIndexes must be an array",
        );
      return {
        binding: validateBindingName(entry.binding, `resources.vectorize[${index}].binding`),
        key: validateResourceKey(entry.key, `resources.vectorize[${index}].key`),
        dimensions,
        metric: entry.metric,
        metadataIndexes: metadataIndexes.map((metadata, metadataIndex) => {
          if (!isObject(metadata))
            throw new InstallerError(
              "artifact_invalid",
              "artifact vectorize metadata index must be an object",
            );
          if (
            metadata.indexType !== "string" &&
            metadata.indexType !== "number" &&
            metadata.indexType !== "boolean"
          ) {
            throw new InstallerError(
              "artifact_invalid",
              `artifact vectorize metadata index ${metadataIndex + 1} has an unsupported type`,
            );
          }
          return {
            propertyName: requireString(metadata.propertyName, "vectorize metadata propertyName"),
            indexType: metadata.indexType,
          };
        }),
      };
    });
  }

  if (input.queues !== undefined) {
    if (!Array.isArray(input.queues))
      throw new InstallerError("artifact_invalid", "artifact resources.queues must be an array");
    resources.queues = input.queues.map((entry, index) => {
      if (!isObject(entry))
        throw new InstallerError(
          "artifact_invalid",
          `artifact resources.queues[${index}] must be an object`,
        );
      const key = validateResourceKey(entry.key, `resources.queues[${index}].key`);
      const consumer =
        entry.consumer === undefined
          ? undefined
          : (() => {
              if (!isObject(entry.consumer))
                throw new InstallerError(
                  "artifact_invalid",
                  `artifact resources.queues[${index}].consumer must be an object`,
                );
              const positive = (value: unknown, label: string): number | undefined => {
                if (value === undefined) return undefined;
                if (typeof value !== "number" || !Number.isFinite(value) || value <= 0)
                  throw new InstallerError(
                    "artifact_invalid",
                    `artifact queue consumer ${label} must be a positive number`,
                  );
                return value;
              };
              const batchSize = positive(entry.consumer.batchSize, "batchSize");
              const maxConcurrencyValue = entry.consumer.maxConcurrency;
              if (
                maxConcurrencyValue !== undefined &&
                maxConcurrencyValue !== null &&
                (typeof maxConcurrencyValue !== "number" ||
                  !Number.isFinite(maxConcurrencyValue) ||
                  maxConcurrencyValue <= 0)
              ) {
                throw new InstallerError(
                  "artifact_invalid",
                  "artifact queue consumer maxConcurrency must be a positive number or null",
                );
              }
              const maxRetries = positive(entry.consumer.maxRetries, "maxRetries");
              const maxWaitTimeMs = positive(entry.consumer.maxWaitTimeMs, "maxWaitTimeMs");
              const retryDelay = positive(entry.consumer.retryDelay, "retryDelay");
              return {
                ...(batchSize !== undefined ? { batchSize } : {}),
                ...(maxConcurrencyValue !== undefined
                  ? { maxConcurrency: maxConcurrencyValue }
                  : {}),
                ...(maxRetries !== undefined ? { maxRetries } : {}),
                ...(maxWaitTimeMs !== undefined ? { maxWaitTimeMs } : {}),
                ...(retryDelay !== undefined ? { retryDelay } : {}),
              };
            })();
      return {
        binding: validateBindingName(entry.binding, `resources.queues[${index}].binding`),
        key,
        ...(entry.deadLetterKey !== undefined
          ? {
              deadLetterKey: validateResourceKey(
                entry.deadLetterKey,
                `resources.queues[${index}].deadLetterKey`,
              ),
            }
          : { deadLetterKey: `${key}-dlq` }),
        ...(consumer ? { consumer } : {}),
      };
    });
  }
  return resources;
}

function validateMigrationEntries(value: unknown, phase: ArtifactPhase): void {
  if (value === undefined) return;
  if (!Array.isArray(value))
    throw new InstallerError(
      "artifact_invalid",
      `artifact ${phase} metadata.migrations must be a Wrangler-style migration array`,
    );
  const allowedKeys = new Set([
    "tag",
    "new_classes",
    "new_sqlite_classes",
    "renamed_classes",
    "transferred_classes",
    "deleted_classes",
  ]);
  const tags = new Set<string>();
  const stringList = (input: unknown, label: string) => {
    if (
      !Array.isArray(input) ||
      input.some((entry) => typeof entry !== "string" || !entry.trim())
    ) {
      throw new InstallerError(
        "artifact_invalid",
        `artifact ${phase} migration ${label} must be a non-empty-string array`,
      );
    }
  };
  for (const [index, entry] of value.entries()) {
    if (!isObject(entry))
      throw new InstallerError(
        "artifact_invalid",
        `artifact ${phase} migration ${index + 1} must be an object`,
      );
    for (const key of Object.keys(entry)) {
      if (!allowedKeys.has(key))
        throw new InstallerError(
          "artifact_invalid",
          `artifact ${phase} migration ${index + 1} uses unsupported key '${key}'`,
        );
    }
    const tag = requireString(entry.tag, `${phase} migration tag`);
    if (tags.has(tag))
      throw new InstallerError(
        "artifact_invalid",
        `artifact ${phase} migration tag '${tag}' is duplicated`,
      );
    tags.add(tag);
    if (entry.new_classes !== undefined) stringList(entry.new_classes, `${index + 1} new_classes`);
    if (entry.new_sqlite_classes !== undefined)
      stringList(entry.new_sqlite_classes, `${index + 1} new_sqlite_classes`);
    if (entry.deleted_classes !== undefined)
      stringList(entry.deleted_classes, `${index + 1} deleted_classes`);
    if (entry.renamed_classes !== undefined) {
      if (!Array.isArray(entry.renamed_classes))
        throw new InstallerError(
          "artifact_invalid",
          `artifact ${phase} migration renamed_classes must be an array`,
        );
      for (const rename of entry.renamed_classes) {
        if (
          !isObject(rename) ||
          typeof rename.from !== "string" ||
          !rename.from.trim() ||
          typeof rename.to !== "string" ||
          !rename.to.trim()
        ) {
          throw new InstallerError(
            "artifact_invalid",
            `artifact ${phase} migration renamed_classes entries require non-empty from/to strings`,
          );
        }
      }
    }
    if (entry.transferred_classes !== undefined) {
      if (!Array.isArray(entry.transferred_classes))
        throw new InstallerError(
          "artifact_invalid",
          `artifact ${phase} migration transferred_classes must be an array`,
        );
      for (const transfer of entry.transferred_classes) {
        if (
          !isObject(transfer) ||
          typeof transfer.from !== "string" ||
          !transfer.from.trim() ||
          typeof transfer.from_script !== "string" ||
          !transfer.from_script.trim() ||
          typeof transfer.to !== "string" ||
          !transfer.to.trim()
        ) {
          throw new InstallerError(
            "artifact_invalid",
            `artifact ${phase} migration transferred_classes entries require non-empty from/from_script/to strings`,
          );
        }
      }
    }
  }
}

function validateRevision(input: unknown, phase: ArtifactPhase): ArtifactRevision {
  if (!isObject(input))
    throw new InstallerError("artifact_invalid", `artifact ${phase} revision must be an object`);
  const metadata = input.metadata === undefined ? {} : input.metadata;
  if (!isObject(metadata))
    throw new InstallerError("artifact_invalid", `artifact ${phase} metadata must be an object`);
  if (!Array.isArray(input.modules) || input.modules.length === 0) {
    throw new InstallerError("artifact_invalid", `artifact ${phase} revision must contain modules`);
  }
  if (input.modules.length > ARTIFACT_LIMITS.maxModulesPerRevision) {
    throw new InstallerError(
      "artifact_invalid",
      `artifact ${phase} revision exceeds ${ARTIFACT_LIMITS.maxModulesPerRevision} modules`,
    );
  }
  const modules = input.modules.map((module, index) => validateModule(module, phase, index));
  const names = new Set<string>();
  let totalBytes = 0;
  for (const module of modules) {
    if (names.has(module.name))
      throw new InstallerError(
        "artifact_invalid",
        `artifact ${phase} module '${module.name}' is duplicated`,
      );
    names.add(module.name);
    totalBytes += module.bytes.length;
  }
  if (totalBytes > ARTIFACT_LIMITS.maxDecodedBytesPerRevision) {
    throw new InstallerError(
      "artifact_invalid",
      `artifact ${phase} revision exceeds ${ARTIFACT_LIMITS.maxDecodedBytesPerRevision} decoded bytes`,
    );
  }
  const mainModule =
    typeof metadata.mainModule === "string" ? metadata.mainModule : modules[0]!.name;
  if (!names.has(mainModule))
    throw new InstallerError(
      "artifact_invalid",
      `artifact ${phase} mainModule '${mainModule}' is not an uploaded module`,
    );
  if (
    typeof metadata.compatibilityDate !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/u.test(metadata.compatibilityDate)
  ) {
    throw new InstallerError(
      "artifact_invalid",
      `artifact ${phase} metadata.compatibilityDate is required (YYYY-MM-DD)`,
    );
  }
  if (
    metadata.compatibilityFlags !== undefined &&
    (!Array.isArray(metadata.compatibilityFlags) ||
      metadata.compatibilityFlags.some((flag) => typeof flag !== "string"))
  ) {
    throw new InstallerError(
      "artifact_invalid",
      `artifact ${phase} metadata.compatibilityFlags must be a string array`,
    );
  }
  if (
    metadata.crons !== undefined &&
    (!Array.isArray(metadata.crons) ||
      metadata.crons.some(
        (cron) => typeof cron !== "string" || cron.trim().split(/\s+/u).length !== 5,
      ))
  ) {
    throw new InstallerError(
      "artifact_invalid",
      `artifact ${phase} metadata.crons must contain five-field cron expressions`,
    );
  }
  validateMigrationEntries(metadata.migrations, phase);
  return { metadata: { ...metadata, mainModule }, modules };
}

function requirementHasContent(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (isObject(value)) return Object.keys(value).length > 0;
  return Boolean(value);
}

function validateRequirements(input: unknown): UnsupportedRequirements {
  if (input === undefined) return {};
  if (!isObject(input))
    throw new InstallerError("artifact_invalid", "artifact requirements must be an object");
  const output: UnsupportedRequirements = {};
  const other: unknown[] = [];
  for (const key of ["containers", "queueConsumers", "workflows", "other"] as const) {
    const value = input[key];
    if (value === undefined) continue;
    if (Array.isArray(value)) output[key] = [...value];
    else if (requirementHasContent(value)) other.push(`malformed ${key} requirement`);
  }
  for (const key of ["assetsJwt", "keepAssets"] as const) {
    const value = input[key];
    if (value === undefined) continue;
    if (typeof value === "boolean") output[key] = value;
    else if (requirementHasContent(value)) other.push(`malformed ${key} requirement`);
  }
  const known = new Set([
    "containers",
    "queueConsumers",
    "workflows",
    "other",
    "assetsJwt",
    "keepAssets",
  ]);
  for (const [key, value] of Object.entries(input)) {
    if (!known.has(key) && requirementHasContent(value))
      other.push(`unrecognized requirement '${key}'`);
  }
  if (other.length > 0)
    output.other = [...(Array.isArray(output.other) ? output.other : []), ...other];
  return output;
}

function validateSecretNames(input: unknown): string[] {
  if (input === undefined) return [];
  if (!Array.isArray(input))
    throw new InstallerError("artifact_invalid", "artifact secretNames must be an array");
  return input.map((value, index) => {
    const name = requireString(value, `secretNames[${index}]`);
    if (!/^[A-Z][A-Z0-9_]{0,63}$/u.test(name))
      throw new InstallerError(
        "artifact_invalid",
        `artifact secretNames[${index}] '${name}' must be an uppercase binding identifier`,
      );
    return name;
  });
}

export async function validateArtifact(input: unknown): Promise<InstallerArtifact> {
  if (!isObject(input))
    throw new InstallerError("artifact_invalid", "artifact manifest must be an object");
  if (input.schemaVersion !== 1)
    throw new InstallerError("artifact_invalid", "artifact schemaVersion must be 1");
  // Uint8Array module bodies canonicalize to their byte length; the pinned
  // per-module sha256 fields carry the actual content identity and are verified below.
  const artifact: InstallerArtifact = {
    schemaVersion: 1,
    id: requireString(input.id, "id"),
    version: requireString(input.version, "version"),
    sha256: await sha256Hex(stableCanonical(input)),
    locked: validateRevision(input.locked, "locked"),
    open: validateRevision(input.open, "open"),
    resources: validateResources(input.resources),
    requirements: validateRequirements(input.requirements),
    secretNames: validateSecretNames(input.secretNames),
  };
  for (const phase of ["locked", "open"] as const) {
    for (const module of artifact[phase].modules) {
      const actual = await sha256Hex(module.bytes);
      if (actual !== module.sha256) {
        throw new InstallerError(
          "artifact_digest_mismatch",
          `artifact ${phase} module '${module.name}' sha256 digest did not match`,
        );
      }
    }
  }
  return artifact;
}

function describeRequirementEntry(entry: unknown): string {
  if (typeof entry === "string") return entry;
  if (isObject(entry)) {
    for (const key of ["name", "className", "binding", "queue", "queueKey", "image"]) {
      if (typeof entry[key] === "string" && entry[key]) return entry[key] as string;
    }
  }
  return "unnamed capability";
}

export function unsupportedArtifactCapabilities(artifact: InstallerArtifact): string[] {
  const unsupported: string[] = [];
  const requirements = artifact.requirements;
  if (Array.isArray(requirements.containers) && requirements.containers.length > 0) {
    unsupported.push(
      `containers (${requirements.containers.map(describeRequirementEntry).join(", ")})`,
    );
  }
  if (requirements.assetsJwt === true || requirements.keepAssets === true)
    unsupported.push("static asset upload JWT / retained assets");
  if (Array.isArray(requirements.queueConsumers) && requirements.queueConsumers.length > 0) {
    unsupported.push(
      `queue consumers (${requirements.queueConsumers.map(describeRequirementEntry).join(", ")})`,
    );
  }
  if (Array.isArray(requirements.workflows) && requirements.workflows.length > 0) {
    unsupported.push(
      `workflows (${requirements.workflows.map(describeRequirementEntry).join(", ")})`,
    );
  }
  if (Array.isArray(requirements.other) && requirements.other.length > 0) {
    unsupported.push(
      `other declared capabilities (${requirements.other.map(describeRequirementEntry).join(", ")})`,
    );
  }
  for (const phase of ["locked", "open"] as const) {
    const metadata = artifact[phase].metadata;
    if (metadata.assets !== undefined || metadata.keepAssets === true) {
      unsupported.push(`${phase} artifact static asset attachment`);
    }
    const bindings = Array.isArray(metadata.bindings) ? metadata.bindings : [];
    for (const binding of bindings) {
      if (!isObject(binding) || typeof binding.type !== "string") {
        unsupported.push(`${phase} artifact malformed binding`);
      } else if (binding.type === "secret_text") {
        unsupported.push(
          `${phase} artifact embedded secret_text binding '${String(binding.name ?? "unnamed")}'`,
        );
      } else if (!supportedExtraBindingTypes.has(binding.type)) {
        unsupported.push(`${phase} artifact binding type '${binding.type}'`);
      }
    }
    if (isObject(metadata.vars)) {
      for (const [name, value] of Object.entries(metadata.vars)) {
        if (
          /(?:TOKEN|SECRET|PASSWORD|PRIVATE_KEY|API_KEY)/u.test(name) &&
          typeof value === "string" &&
          value.length > 0
        ) {
          unsupported.push(`${phase} artifact secret-looking plain-text variable '${name}'`);
        }
      }
    }
  }
  return [...new Set(unsupported)];
}

export function assertArtifactSupported(artifact: InstallerArtifact): void {
  const unsupported = unsupportedArtifactCapabilities(artifact);
  if (unsupported.length === 0) return;
  throw new ManualPrerequisiteError(
    `The artifact requires capabilities the raw Cloudflare API installer does not provision: ${unsupported.join("; ")}.`,
    [
      "Provision the listed capability with the repository lock-first CLI or Cloudflare dashboard before using this artifact.",
      "For the Shiba backend, run the complementary CLI path (`node scripts/deploy.mjs --stage=prod --lock-first`) for containers, workflows, untyped queue-consumer requirements, static assets, and secrets.",
      "Alternatively provide an artifact whose manifest omits those capabilities. The installer will not pretend unsupported bindings or consumers exist.",
    ],
  );
}

export class MissingArtifactProvider implements ArtifactProvider {
  description = "missing";

  loadArtifact(): Promise<unknown> {
    return Promise.reject(
      new ManualPrerequisiteError("No installer artifact provider is configured.", [
        "Set INSTALLER_ARTIFACT_MANIFEST_URL to an HTTPS artifact manifest whose modules carry sha256 digests.",
        "The manifest URL host is the only module host allowed unless INSTALLER_ARTIFACT_URL_ALLOWLIST names additional exact hosts.",
        "The installer does not fabricate or fetch an unsigned backend artifact when this boundary is absent.",
      ]),
    );
  }
}

function parseArtifactUrl(value: string, label: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new InstallerError("artifact_url_invalid", `${label} is not a valid URL`);
  }
  const localHttp =
    url.protocol === "http:" && ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
  if (url.protocol !== "https:" && !localHttp)
    throw new InstallerError("artifact_url_invalid", `${label} must use HTTPS`);
  if (url.username || url.password)
    throw new InstallerError(
      "artifact_url_invalid",
      `${label} must not contain embedded credentials`,
    );
  return url;
}

async function readLimited(response: Response, limit: number, label: string): Promise<Bytes> {
  if (!response.ok)
    throw new InstallerError(
      "artifact_fetch_failed",
      `${label} fetch returned HTTP ${response.status}`,
    );
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > limit)
      throw new InstallerError("artifact_too_large", `${label} exceeds the ${limit}-byte limit`);
    return bytes;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.length;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      throw new InstallerError("artifact_too_large", `${label} exceeds the ${limit}-byte limit`);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

export class HttpArtifactProvider implements ArtifactProvider {
  readonly description = "https-manifest";
  readonly #manifestUrl: URL;
  readonly #allowedHosts: Set<string>;
  readonly #fetchImpl: typeof fetch;

  constructor(manifestUrl: string, allowlistHosts: string[] = [], fetchImpl: typeof fetch = fetch) {
    this.#manifestUrl = parseArtifactUrl(manifestUrl, "INSTALLER_ARTIFACT_MANIFEST_URL");
    this.#allowedHosts = new Set([
      this.#manifestUrl.host.toLowerCase(),
      ...allowlistHosts.map((host) => host.trim().toLowerCase()).filter(Boolean),
    ]);
    this.#fetchImpl = fetchImpl;
  }

  async #fetchNoRedirect(url: URL): Promise<Response> {
    let response: Response;
    try {
      response = await this.#fetchImpl(url, {
        redirect: "manual",
        headers: { Accept: "application/json, application/octet-stream" },
      });
    } catch (error) {
      throw new InstallerError(
        "artifact_fetch_failed",
        `artifact fetch failed: ${sanitizeErrorText(error)}`,
      );
    }
    if (response.status >= 300 && response.status < 400) {
      throw new InstallerError(
        "artifact_redirect_refused",
        "artifact downloads do not follow redirects; use a digest-pinned direct HTTPS URL",
      );
    }
    return response;
  }

  async loadArtifact(): Promise<unknown> {
    const manifestBytes = await readLimited(
      await this.#fetchNoRedirect(this.#manifestUrl),
      ARTIFACT_LIMITS.maxManifestBytes,
      "artifact manifest",
    );
    let raw: Record<string, unknown>;
    try {
      raw = JSON.parse(new TextDecoder().decode(manifestBytes)) as Record<string, unknown>;
    } catch {
      throw new InstallerError("artifact_invalid", "artifact manifest is not valid JSON");
    }
    for (const phase of ["locked", "open"] as const) {
      const revision = raw[phase];
      if (!isObject(revision) || !Array.isArray(revision.modules)) continue;
      let decodedTotal = 0;
      const decodedModules = [];
      for (const module of revision.modules) {
        if (!isObject(module)) {
          decodedModules.push(module);
          continue;
        }
        let decoded: Record<string, unknown> = module;
        if (typeof module.contentBase64 === "string") {
          decoded = { ...module, bytes: base64ToBytes(module.contentBase64) };
        } else if (typeof module.url === "string") {
          const moduleUrl = parseArtifactUrl(module.url, "artifact module URL");
          if (!this.#allowedHosts.has(moduleUrl.host.toLowerCase())) {
            throw new InstallerError(
              "artifact_host_refused",
              "artifact module URL host is not in the explicit artifact URL allowlist",
            );
          }
          decoded = {
            ...module,
            bytes: await readLimited(
              await this.#fetchNoRedirect(moduleUrl),
              ARTIFACT_LIMITS.maxDecodedBytesPerRevision,
              `artifact module '${String(module.name ?? "unnamed")}'`,
            ),
          };
        }
        if (decoded.bytes instanceof Uint8Array) {
          decodedTotal += decoded.bytes.length;
          if (decodedTotal > ARTIFACT_LIMITS.maxDecodedBytesPerRevision) {
            throw new InstallerError(
              "artifact_too_large",
              `artifact ${phase} revision exceeds the ${ARTIFACT_LIMITS.maxDecodedBytesPerRevision}-byte aggregate decoded limit`,
            );
          }
        }
        decodedModules.push(decoded);
      }
      revision.modules = decodedModules;
    }
    return raw;
  }
}

export class StaticArtifactProvider implements ArtifactProvider {
  readonly description = "static-test-provider";
  readonly #artifact: unknown;

  constructor(artifact: unknown) {
    this.#artifact = artifact;
  }

  loadArtifact(): Promise<unknown> {
    return Promise.resolve(structuredClone(this.#artifact));
  }
}

export function artifactProviderFromEnv(
  env: Record<string, string | undefined>,
  fetchImpl: typeof fetch = fetch,
): ArtifactProvider {
  const url = env.INSTALLER_ARTIFACT_MANIFEST_URL?.trim();
  if (!url) return new MissingArtifactProvider();
  const allowlist = (env.INSTALLER_ARTIFACT_URL_ALLOWLIST ?? "")
    .split(",")
    .map((host) => host.trim())
    .filter(Boolean);
  return new HttpArtifactProvider(url, allowlist, fetchImpl);
}

export async function loadValidatedArtifact(
  provider: ArtifactProvider,
): Promise<InstallerArtifact> {
  return validateArtifact(await provider.loadArtifact());
}
