import { Schema } from "effect";

const Ok = Schema.Literal(true);
const NullableString = Schema.NullOr(Schema.String);
const NullableNumber = Schema.NullOr(Schema.Number);

const DiffFile = Schema.Struct({
  path: Schema.String,
  previousPath: Schema.optionalKey(Schema.String),
  state: Schema.Literals(["added", "modified", "deleted", "renamed", "copied"]),
  additions: Schema.Number,
  deletions: Schema.Number,
  patch: Schema.String,
  truncated: Schema.optionalKey(Schema.Literal(true)),
  truncatedReason: Schema.optionalKey(Schema.Literal("binary")),
});

export const ThreadDiffResponse = Schema.Struct({
  ok: Ok,
  diff: Schema.Struct({
    threadId: Schema.String,
    mode: Schema.Literals(["uncommitted", "base", "pr"]),
    files: Schema.Array(DiffFile),
    stats: Schema.Struct({ files: Schema.Number, additions: Schema.Number, deletions: Schema.Number }),
    source: Schema.Literals(["run_inline", "run_inline_tail"]),
    effectiveMode: Schema.Literal("base"),
    isFallback: Schema.Boolean,
    unavailableReason: Schema.optionalKey(Schema.Literal("no_diff_recorded")),
  }),
}).annotate({ identifier: "V1ThreadDiff" });

export const CheckpointListResponse = Schema.Struct({
  ok: Ok,
  nextCursor: NullableString,
  checkpoints: Schema.Array(Schema.Struct({
    id: Schema.String,
    threadId: Schema.String,
    runId: Schema.String,
    label: Schema.Literals(["baseline", "settle"]),
    gitCommitSha: Schema.Null,
    createdAt: Schema.String,
  })),
}).annotate({ identifier: "V1CheckpointList" });

export const CheckpointRestoreResponse = Schema.Struct({
  ok: Ok,
  result: Schema.Struct({
    threadId: Schema.String,
    checkpointId: Schema.String,
    status: Schema.Literal("waiting"),
    approvalId: Schema.optionalKey(Schema.String),
  }),
}).annotate({ identifier: "V1CheckpointRestore", httpApiStatus: 202 });

export const CheckpointRestoreBody = Schema.Struct({
  clientOperationId: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "V1CheckpointRestoreBody" });

export const PullRequestCreateResponse = Schema.Struct({
  ok: Ok,
  pullRequest: Schema.Struct({
    id: Schema.String,
    threadId: Schema.String,
    number: Schema.Number,
    url: Schema.String,
    repoFullName: Schema.String,
    state: Schema.String,
    headRef: Schema.String,
    headSha: Schema.String,
    baseRef: Schema.String,
    draft: Schema.Boolean,
  }),
}).annotate({ identifier: "V1PullRequestCreated", httpApiStatus: 201 });

export const PullRequestCreateBody = Schema.Struct({
  title: Schema.optionalKey(NullableString),
  body: Schema.optionalKey(NullableString),
  draft: Schema.optionalKey(Schema.Boolean),
  clientOperationId: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "V1PullRequestCreateBody" });

export const PullRequestReadyResponse = Schema.Struct({
  ok: Ok,
  result: Schema.Struct({
    changed: Schema.Boolean,
    draft: Schema.Literal(false),
    number: Schema.Number,
    repoFullName: Schema.String,
    state: Schema.String,
  }),
}).annotate({ identifier: "V1PullRequestReady" });

export const PullRequestStatusResponse = Schema.Struct({
  ok: Ok,
  pullRequestStatus: Schema.Struct({
    number: Schema.Number,
    url: Schema.String,
    repoFullName: Schema.String,
    provider: Schema.Literal("github"),
    title: Schema.String,
    body: NullableString,
    descriptionAvailable: Schema.Literal(true),
    state: Schema.String,
    draft: Schema.Boolean,
    mergeable: Schema.Literals(["unknown", "mergeable", "conflicting"]),
    checks: Schema.Array(Schema.Struct({
      id: Schema.Number,
      name: Schema.String,
      status: Schema.String,
      conclusion: NullableString,
      startedAt: NullableString,
      completedAt: NullableString,
      url: NullableString,
    })),
    checksAvailable: Schema.Literal(true),
    additions: NullableNumber,
    deletions: NullableNumber,
    changedFiles: NullableNumber,
    baseRef: Schema.String,
    headRef: Schema.String,
    headSha: Schema.String,
  }),
}).annotate({ identifier: "V1PullRequestStatus" });

export const PullRequestCommentsResponse = Schema.Struct({
  ok: Ok,
  pullRequestComments: Schema.Struct({
    number: Schema.Number,
    repoFullName: Schema.String,
    commentsAvailable: Schema.Literal(true),
    unresolvedCount: Schema.Number,
    comments: Schema.Array(Schema.Struct({
      id: Schema.String,
      authorLogin: NullableString,
      authorAvatarUrl: NullableString,
      body: Schema.String,
      createdAt: Schema.String,
      path: NullableString,
      line: NullableNumber,
      url: Schema.String,
      isOutdated: Schema.Boolean,
    })),
  }),
}).annotate({ identifier: "V1PullRequestComments" });

export const PullRequestMergeBody = Schema.Struct({
  pullRequestId: Schema.optionalKey(Schema.String),
  expectedHeadSha: Schema.String,
  mergeMethod: Schema.optionalKey(Schema.Literals(["merge", "squash", "rebase"])),
  commitTitle: Schema.optionalKey(Schema.String),
  commitMessage: Schema.optionalKey(Schema.String),
  clientOperationId: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "V1PullRequestMergeBody" });

export const ReviewLoopBody = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  autoMerge: Schema.optionalKey(Schema.Boolean),
  pullRequestId: Schema.optionalKey(Schema.String),
  clientOperationId: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "V1ReviewLoopBody" });

export const ReviewFindingTriageBody = Schema.Record(Schema.String, Schema.Unknown)
  .annotate({ identifier: "V1ReviewFindingTriageBody" });

/** The orchestrator's own JSON body, relayed unchanged. */
export const OrchestratorResult = Schema.Record(Schema.String, Schema.Unknown)
  .annotate({ identifier: "V1OrchestratorResult" });

export const PreviewResponse = Schema.Struct({
  ok: Ok,
  preview: Schema.Struct({
    name: Schema.String,
    status: Schema.Literal("unsupported"),
    reason: Schema.String,
    port: Schema.optionalKey(Schema.Number),
    gateway: Schema.optionalKey(Schema.Null),
  }),
}).annotate({ identifier: "V1Preview" });

export const RepositoryInstallationsResponse = Schema.Struct({
  ok: Ok,
  installations: Schema.Array(Schema.Struct({
    id: Schema.String,
    installationId: Schema.Number,
    apiBaseUrl: Schema.String,
    accountLogin: Schema.String,
    accountType: Schema.String,
    repositories: Schema.Array(Schema.Struct({
      id: Schema.String,
      installationId: Schema.String,
      repositoryId: Schema.Number,
      fullName: Schema.String,
      apiBaseUrl: Schema.String,
      cloneUrl: Schema.String,
      language: NullableString,
      framework: Schema.Null,
      defaultBranch: Schema.String,
      private: Schema.Boolean,
    })),
  })),
}).annotate({ identifier: "V1RepositoryInstallations" });

export const RepositoryListResponse = Schema.Struct({
  ok: Ok,
  repositories: Schema.Array(Schema.Struct({
    id: Schema.String,
    fullName: Schema.String,
    defaultBranch: Schema.String,
    private: Schema.Boolean,
  })),
}).annotate({ identifier: "V1RepositoryList" });

export const RepositoryBranchesResponse = Schema.Struct({
  ok: Ok,
  branches: Schema.Array(Schema.String),
}).annotate({ identifier: "V1RepositoryBranches" });

const ScriptSetting = Schema.Struct({ enabled: Schema.Boolean, command: NullableString });

export const RepositoryInspectionResponse = Schema.Struct({
  ok: Ok,
  inspection: Schema.Struct({
    framework: NullableString,
    settings: Schema.Struct({
      path: Schema.String,
      previewPort: NullableNumber,
      invalid: Schema.Boolean,
      scripts: Schema.Struct({
        setup: Schema.optionalKey(ScriptSetting),
        run: Schema.optionalKey(ScriptSetting),
        archive: Schema.optionalKey(ScriptSetting),
      }),
    }),
  }),
}).annotate({ identifier: "V1RepositoryInspection" });

/** A query value; repeats are tolerated (the first one wins) as they always were. */
export const QueryText = Schema.optionalKey(Schema.Union([Schema.String, Schema.Array(Schema.String)]));
