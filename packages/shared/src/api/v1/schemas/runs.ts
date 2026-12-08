import { Schema } from "effect";

const RunStatus = Schema.Literals(["queued", "running", "completed", "cancelled", "failed"]);
const Timestamp = Schema.String;

const Provenance = Schema.Struct({
  onboarding: Schema.optionalKey(Schema.Struct({
    draftTaskId: Schema.String,
    version: Schema.Number,
    sources: Schema.Array(Schema.Struct({ id: Schema.String, version: Schema.Number, sha256: Schema.String })),
  })),
  skills: Schema.optionalKey(Schema.Array(Schema.Struct({ skillId: Schema.String, version: Schema.Number, name: Schema.String }))),
  customAgent: Schema.optionalKey(Schema.Struct({ id: Schema.String, version: Schema.Number })),
});

const Review = Schema.Struct({
  status: Schema.Literals(["pending_review", "approved", "changes_requested"]),
  revision: Schema.optionalKey(Schema.Number),
  updatedAt: Schema.optionalKey(Schema.Number),
  note: Schema.optionalKey(Schema.String),
});

const Deliverable = Schema.Struct({
  path: Schema.String,
  mediaType: Schema.String,
  bytes: Schema.Number,
  sha256: Schema.String,
  artifactId: Schema.optionalKey(Schema.String),
  version: Schema.optionalKey(Schema.Number),
  sourceRunId: Schema.optionalKey(Schema.String),
  provenance: Schema.optionalKey(Provenance),
  review: Schema.optionalKey(Review),
});

const deliverableFields = {
  expectedDeliverables: Schema.optionalKey(Schema.Array(Schema.String)),
  deliverables: Schema.optionalKey(Schema.Array(Deliverable)),
};

const Message = Schema.Struct({
  id: Schema.String,
  threadId: Schema.String,
  runId: Schema.String,
  role: Schema.String,
  kind: Schema.String,
  content: Schema.String,
  createdAt: Timestamp,
});

export const RunsListResponse = Schema.Struct({
  ok: Schema.Literal(true),
  nextCursor: Schema.Null,
  runs: Schema.Array(Schema.Struct({
    id: Schema.String,
    threadId: Schema.String,
    status: RunStatus,
    ...deliverableFields,
    createdAt: Timestamp,
    startedAt: Schema.NullOr(Timestamp),
    finishedAt: Schema.NullOr(Timestamp),
  })),
});

export const RunStateResponse = Schema.Struct({
  ok: Schema.Literal(true),
  run: Schema.Struct({
    runId: Schema.String,
    status: RunStatus,
    finishedAt: Schema.NullOr(Timestamp),
    ...deliverableFields,
    userMessage: Message,
    assistantMessage: Schema.NullOr(Message),
  }),
});

export const ActiveRunResponse = Schema.Struct({
  ok: Schema.Literal(true),
  activeRun: Schema.NullOr(Schema.Struct({ runId: Schema.String, status: RunStatus })),
});

export const RunFailureResponse = Schema.Struct({
  ok: Schema.Literal(true),
  detail: Schema.Struct({ code: Schema.String, message: Schema.String, timedOut: Schema.Boolean }),
});

export const RunActivityResponse = Schema.Struct({
  ok: Schema.Literal(true),
  items: Schema.Array(Schema.Struct({
    kind: Schema.Literal("tool"),
    id: Schema.String,
    threadId: Schema.String,
    runId: Schema.String,
    toolName: Schema.String,
    status: Schema.String,
    createdAt: Timestamp,
    description: Schema.String,
  })),
  hasMore: Schema.Boolean,
  nextCursor: Schema.NullOr(Schema.String),
  activitySpanDurationMs: Schema.NullOr(Schema.Number),
  activeDurationMs: Schema.Null,
  activeDurationProvenance: Schema.Literal("unknown"),
});

export const RunActivityBoundsResponse = Schema.Struct({
  ok: Schema.Literal(true),
  bounds: Schema.Struct({
    firstActivityAt: Schema.NullOr(Timestamp),
    lastActivityAt: Schema.NullOr(Timestamp),
    durationMs: Schema.NullOr(Schema.Number),
  }),
});

export const StopRunResponse = Schema.Struct({
  ok: Schema.Literal(true),
  result: Schema.Struct({ threadId: Schema.String, runId: Schema.String, status: RunStatus }),
}).annotate({ httpApiStatus: 202 });

export const RetryRunResponse = Schema.Struct({
  ok: Schema.Literal(true),
  result: Schema.Struct({ threadId: Schema.String, status: Schema.Literal("waiting"), approvalId: Schema.optionalKey(Schema.String) }),
}).annotate({ httpApiStatus: 202 });

const mutationRest = [Schema.Record(Schema.String, Schema.Unknown)] as const;

export const StopRunMutationBody = Schema.StructWithRest(
  Schema.Struct({ runId: Schema.String, clientOperationId: Schema.optionalKey(Schema.String) }),
  mutationRest,
);

export const RetryRunMutationBody = Schema.StructWithRest(
  Schema.Struct({ runId: Schema.optionalKey(Schema.String), clientOperationId: Schema.optionalKey(Schema.String) }),
  mutationRest,
);

export const V1RunsBadRequest = Schema.Struct({
  ok: Schema.Literal(false),
  error: Schema.Literals(["invalid_thread", "invalid_limit", "invalid_cursor", "invalid_request", "invalid_idempotency_key"]),
}).annotate({ identifier: "V1RunsBadRequest", httpApiStatus: 400 });

export const V1RunsNotFound = Schema.Struct({
  ok: Schema.Literal(false),
  error: Schema.Literals(["run_not_found", "run_failure_not_found"]),
}).annotate({ identifier: "V1RunsNotFound", httpApiStatus: 404 });

export const V1RunsConflict = Schema.Struct({
  ok: Schema.Literal(false),
  error: Schema.Literals(["run_active", "environment_discarded"]),
}).annotate({ identifier: "V1RunsConflict", httpApiStatus: 409 });
