import type { ArtifactRevision, InstallerArtifact } from "./artifact.ts";
import { InstallerError } from "./errors.ts";
import type { InstallerConfig } from "./model.ts";

// Machine callers authenticate inside the Worker and cannot complete a Cloudflare
// Access interactive login. This path list mirrors the repository's alchemy
// deployment contract; it is data, not code, from that complementary installer.
export const MACHINE_BYPASS_PATHS = Object.freeze([
  "/api/slack/events",
  "/api/slack/sync/events",
  "/api/slack/command",
  "/api/slack/interact",
  "/api/slack/employees/*",
  "/api/telegram/webhook",
  "/api/discord/interactions",
  "/api/teams/messages",
  "/api/teams/sync/notifications",
  "/api/github/webhook",
  "/api/linear/webhook",
  "/api/sentry/webhook",
  "/api/billing/stripe/webhook",
  "/mcp",
  "/mcp/*",
  "/api/v1",
  "/api/v1/*",
  "/api/agent-host/*",
  "/api/local/*",
  "/api/automations/*/trigger",
  "/api/hooks/*",
  "/api/waitlist",
  "/api/trigger",
  "/internal/health",
  "/api/artifacts/download",
]);

export interface ProvisionedResources {
  account?: { id: string; name?: string };
  gateway?: { id: string; created?: boolean; updated?: boolean };
  kv?: Record<string, { id: string; title: string; adopted: boolean }>;
  d1?: Record<string, { id: string; name: string; adopted: boolean }>;
  r2?: Record<string, { name: string; adopted: boolean }>;
  vectorize?: Record<string, { name: string; adopted: boolean; metadataIndexes: string[] }>;
  queues?: Record<
    string,
    {
      name: string;
      id?: string;
      deadLetterName: string;
      deadLetterId?: string;
      adopted: boolean;
      consumerId?: string;
    }
  >;
  access?: { dashboardAppId: string; machineAppId: string; aud: string };
  uploads?: Record<string, { uploadedAt: string; artifactSha256: string }>;
  publish?: Record<string, unknown>;
}

function fnv1a(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

export function installResourceName(workerName: string, key: string, maxLength = 63): string {
  const base = `${workerName}-${key}`.toLowerCase();
  if (base.length <= maxLength) return base;
  const hash = fnv1a(`${workerName}:${key}`);
  const suffix = `-${hash}-${key}`;
  const prefixLength = Math.max(1, maxLength - suffix.length);
  const prefix = workerName.slice(0, prefixLength).replace(/-+$/u, "") || "x";
  return `${prefix}${suffix}`.slice(0, maxLength).replace(/-+$/u, "");
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function templateVars(value: string, replacements: Record<string, string>): string {
  let output = value;
  for (const [key, replacement] of Object.entries(replacements)) {
    output = output.replaceAll(`{${key}}`, replacement);
  }
  const unresolved = output.match(/\{[A-Za-z0-9_]+\}/u);
  if (unresolved)
    throw new InstallerError(
      "artifact_invalid",
      `artifact variable contains unresolved placeholder ${unresolved[0]}`,
    );
  return output;
}

function pushBinding(
  bindings: Array<Record<string, unknown>>,
  binding: Record<string, unknown>,
): void {
  const name = typeof binding.name === "string" ? binding.name : "";
  if (!name) throw new InstallerError("artifact_invalid", "a Worker binding is missing its name");
  if (bindings.some((existing) => existing.name === name)) {
    throw new InstallerError("artifact_invalid", `Worker binding '${name}' is duplicated`);
  }
  bindings.push(binding);
}

function buildMigrationsPayload(
  value: unknown,
  currentMigrationTag: string | undefined,
): Record<string, unknown> | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const entries = value.filter(
    (entry): entry is Record<string, unknown> => isObject(entry) && typeof entry.tag === "string",
  );
  if (entries.length !== value.length)
    throw new InstallerError("artifact_invalid", "artifact migrations are malformed");
  const stripTag = (entry: Record<string, unknown>) => {
    const { tag: _tag, ...step } = entry;
    return step;
  };
  const newTag = entries[entries.length - 1]?.tag as string;
  if (currentMigrationTag) {
    const foundIndex = entries.findIndex((entry) => entry.tag === currentMigrationTag);
    if (foundIndex === entries.length - 1) return undefined;
    const steps = (foundIndex >= 0 ? entries.slice(foundIndex + 1) : entries).map(stripTag);
    return { old_tag: currentMigrationTag, new_tag: newTag, steps };
  }
  return { new_tag: newTag, steps: entries.map(stripTag) };
}

export function buildUploadMetadata(input: {
  artifact: InstallerArtifact;
  revision: ArtifactRevision;
  phase: "locked" | "open";
  config: InstallerConfig;
  resources: ProvisionedResources;
  accessAud?: string;
  currentMigrationTag?: string;
}): Record<string, unknown> {
  const { artifact, revision, phase, config, resources, accessAud } = input;
  const metadata = revision.metadata;
  const bindings: Array<Record<string, unknown>> = [];
  if (Array.isArray(metadata.bindings)) {
    for (const binding of metadata.bindings) {
      if (!isObject(binding))
        throw new InstallerError(
          "artifact_invalid",
          `${phase} artifact contains a malformed binding`,
        );
      pushBinding(bindings, { ...binding });
    }
  }

  const gatewayId = resources.gateway?.id ?? "";
  const replacements = {
    workerName: config.workerName,
    workerHost: config.workerHost,
    betterAuthUrl: `https://${config.workerHost}`,
    gatewayId,
    accessAud: accessAud ?? "",
  };

  if (phase === "open") {
    for (const spec of artifact.resources.kv ?? []) {
      const resource = resources.kv?.[spec.binding];
      if (!resource)
        throw new InstallerError(
          "resource_inventory_incomplete",
          `KV binding ${spec.binding} has not been provisioned`,
        );
      pushBinding(bindings, {
        type: "kv_namespace",
        name: spec.binding,
        namespace_id: resource.id,
      });
    }
    for (const spec of artifact.resources.d1 ?? []) {
      const resource = resources.d1?.[spec.binding];
      if (!resource)
        throw new InstallerError(
          "resource_inventory_incomplete",
          `D1 binding ${spec.binding} has not been provisioned`,
        );
      pushBinding(bindings, { type: "d1", name: spec.binding, database_id: resource.id });
    }
    for (const spec of artifact.resources.r2 ?? []) {
      const resource = resources.r2?.[spec.binding];
      if (!resource)
        throw new InstallerError(
          "resource_inventory_incomplete",
          `R2 binding ${spec.binding} has not been provisioned`,
        );
      pushBinding(bindings, { type: "r2_bucket", name: spec.binding, bucket_name: resource.name });
    }
    for (const spec of artifact.resources.vectorize ?? []) {
      const resource = resources.vectorize?.[spec.binding];
      if (!resource)
        throw new InstallerError(
          "resource_inventory_incomplete",
          `Vectorize binding ${spec.binding} has not been provisioned`,
        );
      pushBinding(bindings, { type: "vectorize", name: spec.binding, index_name: resource.name });
    }
    for (const spec of artifact.resources.queues ?? []) {
      const resource = resources.queues?.[spec.binding];
      if (!resource)
        throw new InstallerError(
          "resource_inventory_incomplete",
          `Queue binding ${spec.binding} has not been provisioned`,
        );
      pushBinding(bindings, { type: "queue", name: spec.binding, queue_name: resource.name });
    }
  }

  const vars = isObject(metadata.vars) ? metadata.vars : {};
  for (const [name, rawValue] of Object.entries(vars)) {
    if (!/^[A-Z][A-Z0-9_]{0,63}$/u.test(name))
      throw new InstallerError(
        "artifact_invalid",
        `artifact variable '${name}' is not an uppercase binding identifier`,
      );
    if (typeof rawValue !== "string")
      throw new InstallerError("artifact_invalid", `artifact variable '${name}' must be a string`);
    pushBinding(bindings, { type: "plain_text", name, text: templateVars(rawValue, replacements) });
  }
  if (phase === "open") {
    if (!gatewayId)
      throw new InstallerError(
        "resource_inventory_incomplete",
        "AI Gateway has not been provisioned",
      );
    if (!accessAud)
      throw new InstallerError(
        "resource_inventory_incomplete",
        "Access application AUD is missing",
      );
    const automaticVars: Record<string, string> = {
      WORKER_HOSTNAME: config.workerHost,
      BETTER_AUTH_URL: `https://${config.workerHost}`,
      GATEWAY_ID: gatewayId,
      REQUIRE_ACCESS: "1",
      ACCESS_AUD: accessAud,
    };
    for (const [name, text] of Object.entries(automaticVars)) {
      const existing = bindings.findIndex((binding) => binding.name === name);
      if (existing >= 0) bindings.splice(existing, 1);
      pushBinding(bindings, { type: "plain_text", name, text });
    }
  }

  const result: Record<string, unknown> = {
    main_module: metadata.mainModule,
    compatibility_date: metadata.compatibilityDate,
    bindings,
    annotations: {
      "workers/message": `${artifact.id}@${artifact.version} ${phase} upload through shiba installer`,
      "workers/tag": `shiba-installer-${phase}`,
    },
  };
  if (Array.isArray(metadata.compatibilityFlags) && metadata.compatibilityFlags.length > 0)
    result.compatibility_flags = metadata.compatibilityFlags;
  const migrations = buildMigrationsPayload(metadata.migrations, input.currentMigrationTag);
  if (migrations) result.migrations = migrations;
  if (isObject(metadata.placement)) result.placement = metadata.placement;
  if (Array.isArray(metadata.tags)) result.tags = metadata.tags;
  if (typeof metadata.logpush === "boolean") result.logpush = metadata.logpush;
  return result;
}

export function buildWorkerMultipart(
  metadata: Record<string, unknown>,
  revision: ArtifactRevision,
): FormData {
  const form = new FormData();
  form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
  for (const module of revision.modules) {
    const bytes = module.bytes.slice();
    form.append(module.name, new Blob([bytes], { type: module.contentType }), module.name);
  }
  return form;
}

export function desiredCrons(revision: ArtifactRevision): string[] {
  const crons = revision.metadata.crons;
  return Array.isArray(crons)
    ? [
        ...new Set(
          crons
            .filter((cron): cron is string => typeof cron === "string")
            .map((cron) => cron.trim()),
        ),
      ].sort()
    : [];
}
