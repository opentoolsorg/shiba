import { Schema } from "effect";

const Operation = Schema.Struct({
  operationId: Schema.String,
  method: Schema.String,
  path: Schema.String,
  permissions: Schema.Array(Schema.String),
});

export const CapabilitiesResponse = Schema.Struct({
  ok: Schema.Literal(true),
  principalId: Schema.String,
  video: Schema.Struct({ enabled: Schema.Boolean, reason: Schema.NullOr(Schema.String) }),
  orgId: Schema.String,
  projectIds: Schema.Null,
  permissions: Schema.Null,
  operations: Schema.Array(Operation),
  availability: Schema.Struct({
    runs: Schema.Boolean,
    models: Schema.Boolean,
    questions: Schema.Boolean,
    compaction: Schema.Boolean,
    fullTranscripts: Schema.Boolean,
    operationReceipts: Schema.Boolean,
    threadMetadata: Schema.Boolean,
  }),
  limits: Schema.Struct({
    eventRetentionDays: Schema.Number,
    idempotencyRetentionDays: Schema.Number,
    credentialLifetimeDays: Schema.Number,
    credentialOverlapHours: Schema.Number,
    attachmentMaxBytes: Schema.Number,
    commandReceiptMaxCount: Schema.Number,
  }),
}).annotate({ identifier: "V1Capabilities" });

export const ModelProvidersResponse = Schema.Struct({
  ok: Schema.Literal(true),
  modelConfigurationRevision: Schema.String,
  providers: Schema.Array(Schema.Struct({ provider: Schema.String, label: Schema.String, defaultModelId: Schema.String })),
  models: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String, provider: Schema.String })),
  runConfig: Schema.Struct({
    defaultModelId: Schema.String,
    defaultReasoning: Schema.String,
    defaultSpeed: Schema.String,
    defaultsVersion: Schema.Number,
    providerMappingsVersion: Schema.Number,
    modelFallbackIds: Schema.Array(Schema.String),
    reasoningOptions: Schema.Array(Schema.String),
    speedOptions: Schema.Array(Schema.String),
  }),
}).annotate({ identifier: "V1ModelProviders" });
