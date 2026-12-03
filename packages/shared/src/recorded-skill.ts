/**
 * Worker ↔ dashboard wire contract for compiling a completed run's retained
 * terminal events into a reviewable skill draft. The draft is descriptive
 * guidance only: it carries no execution authority and no credential values.
 */
export interface RecordedSkillParameter {
  /** Placeholder inserted into the generated instructions, without braces. */
  name: string;
  /** Human-readable reason the value must be supplied fresh at replay. */
  description: string;
  /** True when the source value was removed because it may be sensitive. */
  sensitive: boolean;
  /** One-based action indexes whose inputs use this placeholder. */
  actions: number[];
}

export interface RecordedSkillAction {
  /** One-based position in the recorded sequence. */
  index: number;
  /** Harness/tool name exactly as observed, after transport decoding. */
  tool: string;
  /** Short model-facing action summary. Sensitive values are placeholders. */
  summary: string;
}

export interface RecordedSkillDraft {
  runId: string;
  name: string;
  instructions: string;
  actions: RecordedSkillAction[];
  parameters: RecordedSkillParameter[];
  /** Count of scalar values replaced because they matched a sensitive key or token shape. */
  redactedCount: number;
  /** True when retention limits or compiler caps omitted part of the recording. */
  truncated: boolean;
  warnings: string[];
}

export interface RecordedSkillPreviewResponse {
  draft: RecordedSkillDraft;
}

export interface RecordedSkillSaveResponse {
  skill: {
    id: string;
    version: number;
    status: string;
    createdAt: number;
    updatedAt: number;
    owned: boolean;
    name: string;
    instructions: string;
  };
  draft: RecordedSkillDraft;
}
