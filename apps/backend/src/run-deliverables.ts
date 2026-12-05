/** Deterministic capture checks; these do not assess a document's semantic quality. */
import { deliverableBudget, deliverableBudgetLimits, deliverableByteLimit, deliverableExtension, deliverableMediaType, expectedDeliverablesSchema, extractBracketedClaimIds, extractBracketedSourceIds, hasDeliverableMagic, isBinaryDeliverablePath, MARKETING_BRIEF_REQUIRED_SECTIONS, MARKETING_CAMPAIGN_REQUIRED_SECTIONS, MARKETING_CLAIM_ID_PATTERN, RESEARCH_SOURCE_ID_PATTERN, type RunArtifactBundle, type RunDeliverable, type RunResultArtifact } from "@shiba/shared";
import type { VerifierKind } from "./role-verifiers.js";
import type { Env } from "./env.js";
import { assertWorkspaceArtifactConfiguration, createArtifactDownloadUrl, type ArtifactDownloadClaims } from "./artifact-download.js";
import { prepareWorkspaceArchive } from "./workspace-archive.js";

export interface CapturedFile {
  path: string;
  content: string | null;
  encoding: "utf8" | "base64";
}

export const MAX_WORKSPACE_ARTIFACT_FILES = 64;
export const MAX_WORKSPACE_ARTIFACT_BYTES = 1_048_576;
export const MAX_WORKSPACE_ARTIFACT_TOTAL_BYTES = 8_388_608;
export const MAX_WORKSPACE_ARCHIVE_BYTES = MAX_WORKSPACE_ARTIFACT_TOTAL_BYTES + MAX_WORKSPACE_ARTIFACT_FILES * 600 + 22;

/** Archive names never follow hidden paths, parent traversal or platform-specific separators. */
export function isWorkspaceArtifactPath(path: string): boolean {
  return path.startsWith("out/") && path.length <= 240 && path === path.trim() &&
    path.split("/").every((part) => part === part.trim() && /^[A-Za-z0-9][A-Za-z0-9._ -]*$/.test(part));
}

function artifactBytes(file: CapturedFile): Uint8Array<ArrayBuffer> {
  if (file.content === null) throw new Error(`Artifact ${file.path} was not captured completely.`);
  if (file.encoding === "utf8") {
    if (file.content.length > MAX_WORKSPACE_ARTIFACT_BYTES) throw new Error(`Artifact ${file.path} exceeds its byte limit.`);
    const bytes = new TextEncoder().encode(file.content);
    if (new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes) !== file.content) {
      throw new Error(`Artifact ${file.path} contains invalid Unicode.`);
    }
    return bytes;
  }
  if (file.content.length > Math.ceil(MAX_WORKSPACE_ARTIFACT_BYTES / 3) * 4 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(file.content)) {
    throw new Error(`Artifact ${file.path} has malformed or excessive byte transport.`);
  }
  const raw = atob(file.content);
  if (btoa(raw) !== file.content) throw new Error(`Artifact ${file.path} has noncanonical byte transport.`);
  return Uint8Array.from(raw, (character) => character.charCodeAt(0));
}

/** Deterministic ZIP store format. Bounded entries avoid ZIP64 and decompression expansion. */
function prepareCapturedWorkspaceArchive(files: readonly CapturedFile[]) {
  const selected = files.filter((file) => file.path.startsWith("out/"));
  if (selected.length > MAX_WORKSPACE_ARTIFACT_FILES) throw new Error("Workspace artifact file count exceeds its limit.");
  const names = new Set<string>();
  let totalBytes = 0;
  const entries = selected.map((file) => {
    if (!isWorkspaceArtifactPath(file.path)) throw new Error("Workspace artifact path is unsafe.");
    const name = file.path.slice(4);
    if (names.has(name.toLowerCase())) throw new Error("Workspace artifact paths must be unique.");
    names.add(name.toLowerCase());
    const bytes = artifactBytes(file);
    if (bytes.byteLength > MAX_WORKSPACE_ARTIFACT_BYTES) throw new Error(`Artifact ${file.path} exceeds its byte limit.`);
    totalBytes += bytes.byteLength;
    if (totalBytes > MAX_WORKSPACE_ARTIFACT_TOTAL_BYTES) throw new Error("Workspace artifact bytes exceed their total limit.");
    return { name, bytes };
  }).sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0);
  return prepareWorkspaceArchive(entries, MAX_WORKSPACE_ARCHIVE_BYTES);
}

/** Buffered adapter for callers that need bytes; persistence uses the stream directly. */
export function workspaceArtifactArchive(files: readonly CapturedFile[]): { bytes: Uint8Array<ArrayBuffer>; fileCount: number } {
  const archive = prepareCapturedWorkspaceArchive(files);
  const bytes = new Uint8Array(archive.byteLength);
  let offset = 0;
  for (const chunk of archive.chunks()) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes, fileCount: archive.fileCount };
}

export function workspaceArchiveStorageKey(scope: string, sha256: string): string {
  if (!/^[a-f0-9]{64}$/.test(scope) || !/^[a-f0-9]{64}$/.test(sha256)) throw new Error("Invalid workspace archive identity.");
  return `run-archives/${scope}/${sha256}.zip`;
}

export async function persistWorkspaceArchive(
  env: Pick<Env, "ARTIFACTS" | "ARTIFACT_SIGNING_KEY" | "WORKER_HOSTNAME">,
  identity: { ownerId: string; runId: string; sandboxId: string },
  files: readonly CapturedFile[],
  now = Date.now(),
  signal?: AbortSignal,
): Promise<RunArtifactBundle> {
  signal?.throwIfAborted();
  if (!identity.ownerId || !identity.runId || !identity.sandboxId ||
      Object.values(identity).some((part) => part.length > 512)) throw new Error("Workspace archive requires an owned run identity.");
  assertWorkspaceArtifactConfiguration(env);
  const archive = prepareCapturedWorkspaceArchive(files);
  const { sha256 } = archive;
  const scopeBytes = new TextEncoder().encode(JSON.stringify([identity.ownerId, identity.runId, identity.sandboxId]));
  const scope = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", scopeBytes)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const claims: ArtifactDownloadClaims = { version: 1, scope, sha256, bytes: archive.byteLength, fileCount: archive.fileCount, issuedAt: now, expiresAt: now + 7 * 24 * 60 * 60 * 1000 };
  // Sign before persisting. Missing signing configuration cannot leave orphaned output behind.
  const downloadUrl = await createArtifactDownloadUrl(env, claims);
  signal?.throwIfAborted();
  const transfer = new AbortController();
  const transferSignal = signal ? AbortSignal.any([signal, transfer.signal]) : transfer.signal;
  const { readable, writable } = new FixedLengthStream(archive.byteLength);
  const pumping = archive.writeTo(writable, transferSignal);
  // Observe producer failures immediately, including while R2 is still consuming the body.
  void pumping.catch((error: unknown) => transfer.abort(error));
  try {
    const stored = await env.ARTIFACTS.put(workspaceArchiveStorageKey(scope, sha256), readable, {
      httpMetadata: { contentType: "application/zip", contentDisposition: 'attachment; filename="artifacts.zip"' },
      customMetadata: { scope, sha256, bytes: String(claims.bytes), fileCount: String(claims.fileCount) },
      sha256,
    });
    if (!stored) throw new Error("Workspace archive could not be stored.");
    await pumping;
    transferSignal.throwIfAborted();
  } catch (error) {
    transfer.abort(error);
    await readable.cancel(error).catch(() => {});
    await pumping.catch(() => {});
    throw error;
  }
  return { path: "artifacts.zip", mediaType: "application/zip", bytes: claims.bytes, sha256, fileCount: claims.fileCount, downloadUrl, expiresAt: claims.expiresAt };
}

function mediaType(path: string): string {
  return deliverableMediaType(path)!;
}

function base64Bytes(content: string): Uint8Array<ArrayBuffer> | null {
  if (content.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(content)) return null;
  const raw = atob(content);
  if (btoa(raw) !== content) return null;
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function containsBinaryControl(content: string): boolean {
  for (let index = 0; index < content.length; index++) {
    const code = content.charCodeAt(index);
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || (code >= 127 && code <= 159)) return true;
  }
  return false;
}

/**
 * Typed shape of the research source ledger the role template instructs the
 * model to produce. Validation is structural verification, not a live-content
 * claim: it proves the ledger is a well-formed array of traceable source
 * records, never that the sources say what the report asserts.
 */
export function validateResearchSourceLedger(content: string): void {
  let parsed: unknown;
  try { parsed = JSON.parse(content); } catch {
    throw new Error("Deliverable research/sources.json is not valid JSON.");
  }
  if (!Array.isArray(parsed)) throw new Error("Deliverable research/sources.json must be a JSON array of source records.");
  const seenIds = new Set<string>();
  for (const [index, entry] of parsed.entries()) {
    const label = `research/sources.json entry ${index + 1}`;
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      throw new Error(`Deliverable ${label} must be an object.`);
    }
    const record = entry as Record<string, unknown>;
    if (typeof record.id !== "string" || !record.id.trim()) throw new Error(`Deliverable ${label} is missing a non-empty "id".`);
    if (!RESEARCH_SOURCE_ID_PATTERN.test(record.id)) {
      throw new Error(`Deliverable ${label} "id" must match the canonical grammar [a-z][a-z0-9-]{0,31}.`);
    }
    if (seenIds.has(record.id)) throw new Error(`Deliverable research/sources.json has duplicate id "${record.id}".`);
    seenIds.add(record.id);
    if (typeof record.title !== "string" || !record.title.trim()) throw new Error(`Deliverable ${label} is missing a non-empty "title".`);
    const hasUrl = typeof record.url === "string" && record.url.trim() !== "";
    const hasPath = typeof record.path === "string" && record.path.trim() !== "";
    if (!hasUrl && !hasPath) throw new Error(`Deliverable ${label} needs a non-empty "url" or "path".`);
    if (typeof record.evidence !== "string" || !record.evidence.trim()) {
      throw new Error(`Deliverable ${label} is missing "evidence" describing what was actually used from the source.`);
    }
    if (record.accessedAt !== undefined && record.accessedAt !== null && typeof record.accessedAt !== "string") {
      throw new Error(`Deliverable ${label} has a non-string "accessedAt".`);
    }
    if (record.accessLimitations !== undefined && record.accessLimitations !== null && typeof record.accessLimitations !== "string") {
      throw new Error(`Deliverable ${label} has a non-string "accessLimitations".`);
    }
  }
}

/** Ids recorded in the ledger must actually be cited in the report when both are captured. */
export function researchSourceIds(content: string): string[] {
  try {
    const parsed = JSON.parse(content);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry) => typeof entry === "object" && entry !== null && typeof (entry as { id?: unknown }).id === "string")
      .map((entry) => (entry as { id: string }).id);
  } catch { return []; }
}



/**
 * Typed shape of the marketing claims ledger the role template instructs the
 * model to produce. Validation is structural verification, not a live-content
 * claim: it proves the ledger is a well-formed array of traceable claim
 * records where every claim names its support, never that the support
 * actually says what the claim asserts.
 */
export function validateMarketingClaimsLedger(content: string): void {
  let parsed: unknown;
  try { parsed = JSON.parse(content); } catch {
    throw new Error("Deliverable marketing/claims.json is not valid JSON.");
  }
  if (!Array.isArray(parsed)) throw new Error("Deliverable marketing/claims.json must be a JSON array of claim records.");
  const seenIds = new Set<string>();
  for (const [index, entry] of parsed.entries()) {
    const label = `marketing/claims.json entry ${index + 1}`;
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      throw new Error(`Deliverable ${label} must be an object.`);
    }
    const record = entry as Record<string, unknown>;
    if (typeof record.id !== "string" || !record.id.trim()) throw new Error(`Deliverable ${label} is missing a non-empty "id".`);
    if (!MARKETING_CLAIM_ID_PATTERN.test(record.id)) {
      throw new Error(`Deliverable ${label} "id" must match the canonical grammar [a-z][a-z0-9-]{0,31}.`);
    }
    if (seenIds.has(record.id)) throw new Error(`Deliverable marketing/claims.json has duplicate id "${record.id}".`);
    seenIds.add(record.id);
    if (typeof record.claim !== "string" || !record.claim.trim()) throw new Error(`Deliverable ${label} is missing a non-empty "claim".`);
    if (!Array.isArray(record.support) || record.support.length === 0) {
      throw new Error(`Deliverable ${label} records no support; unsupported claims belong in the brief's Unsupported claims section, not the ledger.`);
    }
    for (const support of record.support) {
      if (typeof support !== "string" || !support.trim()) {
        throw new Error(`Deliverable ${label} has a support entry that is not a non-empty file path or source URL string.`);
      }
    }
  }
}

/** Ids recorded in the claims ledger. */
export function marketingClaimIds(content: string): string[] {
  try {
    const parsed = JSON.parse(content);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry) => typeof entry === "object" && entry !== null && typeof (entry as { id?: unknown }).id === "string")
      .map((entry) => (entry as { id: string }).id);
  } catch { return []; }
}

/** Required-section enforcement: each canonical section must appear as a markdown heading. */
function validateRequiredSections(path: string, content: string, sections: readonly string[]): void {
  const headings = new Set(
    content.split("\n")
      .map((line) => /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line)?.[1]?.trim().toLowerCase())
      .filter((heading): heading is string => typeof heading === "string"),
  );
  const missing = sections.filter((section) => !headings.has(section));
  if (missing.length > 0) {
    throw new Error(`Deliverable ${path} is missing required section heading(s): ${missing.map((section) => section.replace(/^\\w/, (c) => c.toUpperCase())).join("; ")}.`);
  }
}

/** Claim-citation closure across brief and campaign, factored for the registry. */
function validateMarketingClaimsClosure(artifacts: readonly { path: string; content: string }[]): void {
  const claimsArtifact = artifacts.find((artifact) => artifact.path === "marketing/claims.json");
  const briefArtifact = artifacts.find((artifact) => artifact.path === "marketing/brief.md");
  const campaignArtifact = artifacts.find((artifact) => artifact.path === "marketing/campaign.md");
  if (!claimsArtifact) return;
  const ledgerIds = marketingClaimIds(claimsArtifact.content);
  const documents = [briefArtifact, campaignArtifact].filter((artifact) => artifact !== undefined);
  if (documents.length === 0) return;
  const citations = documents.flatMap((artifact) => extractBracketedClaimIds(artifact.content));
  const unknown = [...new Set(citations)].filter((id) => !ledgerIds.includes(id));
  if (unknown.length) {
    throw new Error(`Deliverable marketing brief/campaign cites unknown claim ids (${unknown.join(", ")}) not present in marketing/claims.json.`);
  }
  const uncited = ledgerIds.filter((id) => !citations.includes(id));
  if (uncited.length > 0) {
    throw new Error(`Deliverable marketing/claims.json records ${uncited.map((id) => `"${id}"`).join(", ")} never cited in marketing/brief.md or marketing/campaign.md; citations must trace to the ledger.`);
  }
}

/**
 * Role-keyed deliverable verifier registry (step 2a): the verifierKind declared
 * in role-journey-contracts.ts dispatches here instead of path literals deciding
 * alone. Research behavior is unchanged — the registry is a dispatch layer over
 * the exact same validators. Operations remains declared-but-unimplemented.
 */
export interface DeliverableVerifier {
  validateFile?: (path: string, content: string) => void;
  validateCross?: (artifacts: readonly { path: string; content: string }[]) => void;
}

export const DELIVERABLE_VERIFIERS: Readonly<Partial<Record<VerifierKind, DeliverableVerifier>>> = {
  research_source_ledger: {
    validateFile: (path, content) => {
      if (path === "research/sources.json") validateResearchSourceLedger(content);
    },
    validateCross: (artifacts) => validateResearchCitationClosure(artifacts),
  },
  marketing_claim_ledger: {
    validateFile: (path, content) => {
      if (path === "marketing/claims.json") validateMarketingClaimsLedger(content);
      if (path === "marketing/brief.md") validateRequiredSections(path, content, MARKETING_BRIEF_REQUIRED_SECTIONS);
      if (path === "marketing/campaign.md") validateRequiredSections(path, content, MARKETING_CAMPAIGN_REQUIRED_SECTIONS);
    },
    validateCross: (artifacts) => validateMarketingClaimsClosure(artifacts),
  },
};

export function deliverableVerifierFor(kind: VerifierKind | undefined): DeliverableVerifier | null {
  if (!kind) return null;
  return DELIVERABLE_VERIFIERS[kind] ?? null;
}

/** Citation closure enforcement, factored so the registry and the legacy path trigger share it. */
function validateResearchCitationClosure(artifacts: readonly { path: string; content: string }[]): void {
  const sourcesArtifact = artifacts.find((artifact) => artifact.path === "research/sources.json");
  const reportArtifact = artifacts.find((artifact) => artifact.path === "research/report.md");
  if (!sourcesArtifact || !reportArtifact) return;
  // Citations are bracketed ids ([s1]) per the canonical contract; a bare
  // substring match would let "s1" pass inside "s10" or unrelated prose, and
  // every bracketed citation must resolve to a ledger id.
  const ledgerIds = researchSourceIds(sourcesArtifact.content);
  const citations = extractBracketedSourceIds(reportArtifact.content);
  const unknown = [...new Set(citations)].filter((id) => !ledgerIds.includes(id));
  if (unknown.length) {
    throw new Error(`Deliverable research/report.md cites unknown source ids (${unknown.join(", ")}) not present in research/sources.json.`);
  }
  const uncited = ledgerIds.filter((id) => !citations.includes(id));
  if (uncited.length > 0) {
    throw new Error(`Deliverable research/sources.json records ${uncited.map((id) => `"${id}"`).join(", ")} never cited in research/report.md; citations must trace to the ledger.`);
  }
}

/** Verifier contracts key on canonical workspace-relative names
 * ("research/sources.json"), while the ephemeral artifact-workspace lane
 * declares the same files under the out/ capture prefix. Strip exactly one
 * leading out/ segment so the declared shape cannot decide whether validation
 * fires; anything else is exact-matched, so unexpected shapes never validate
 * as ledger files. */
function canonicalVerifierPath(path: string): string {
  return path.startsWith("out/") ? path.slice(4) : path;
}

/** Only the approved paths become artifacts, in the approved order. */
export async function verifyExpectedDeliverables(
  expected: string[] | undefined,
  files: readonly CapturedFile[],
  options: { verifierKind?: VerifierKind } = {},
): Promise<RunResultArtifact[]> {
  if (expected === undefined) return [];
  const parsed = expectedDeliverablesSchema.safeParse(expected);
  if (!parsed.success) throw new Error("Invalid expected deliverable paths.");
  const artifacts: RunResultArtifact[] = [];
  const totals = { text: 0, report: 0, "office-media": 0 };
  for (const path of parsed.data) {
    const matches = files.filter((file) => file.path === path);
    if (matches.length !== 1) {
      throw new Error(`Deliverable ${path} must have exactly one complete captured file; found ${matches.length}.`);
    }
    const file = matches[0]!;
    let encoded: Uint8Array<ArrayBuffer>;
    let content: string;
    let encoding: "base64" | undefined;
    const limit = deliverableByteLimit(path);
    if (isBinaryDeliverablePath(path)) {
      if (file.content !== null && file.content.length > Math.ceil(limit / 3) * 4) {
        throw new Error(`Deliverable ${path} exceeds ${limit} bytes; refusing truncated output.`);
      }
      const bytes = file.encoding === "base64" && file.content !== null ? base64Bytes(file.content) : null;
      if (!bytes || !hasDeliverableMagic(path, bytes)) throw new Error(`Deliverable ${path} is not a valid ${deliverableExtension(path).toUpperCase()} file.`);
      encoded = bytes;
      content = file.content!;
      encoding = "base64";
    } else {
      if (file.encoding !== "utf8" || file.content === null) {
        throw new Error(`Deliverable ${path} must be a complete UTF-8 file.`);
      }
      content = file.content;
      if (!content.trim()) throw new Error(`Deliverable ${path} is empty.`);
      encoded = new TextEncoder().encode(content);
      if (new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(encoded) !== content || containsBinaryControl(content)) {
        throw new Error(`Deliverable ${path} contains binary or invalid UTF-8 text.`);
      }
    }
    if (encoded.byteLength > limit) throw new Error(`Deliverable ${path} exceeds ${limit} bytes; refusing truncated output.`);
    const budget = deliverableBudget(path);
    totals[budget] += encoded.byteLength;
    if (totals[budget] > deliverableBudgetLimits[budget]) {
      const label = budget === "report" ? "HTML and PDF deliverables" : budget === "office-media" ? "Office and media deliverables" : "Deliverables";
      throw new Error(`${label} exceed ${deliverableBudgetLimits[budget]} bytes in total.`);
    }
    if (path.toLowerCase().endsWith(".json")) {
      try { JSON.parse(content); } catch {
        throw new Error(`Deliverable ${path} is not valid JSON.`);
      }
    }
    const verifier = deliverableVerifierFor(options.verifierKind);
    const verifierPath = canonicalVerifierPath(path);
    if (verifier?.validateFile) {
      verifier.validateFile(verifierPath, content);
    } else if (verifierPath === "research/sources.json") {
      // Legacy path trigger: research paths validate even when the caller does
      // not know the verifier kind — same canonical-path keying as the registry.
      validateResearchSourceLedger(content);
    }
    const digest = await crypto.subtle.digest("SHA-256", encoded);
    const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    artifacts.push({ path, mediaType: mediaType(path), bytes: encoded.byteLength, sha256, content, ...(encoding ? { encoding } : {}) });
  }
  const verifier = deliverableVerifierFor(options.verifierKind);
  const canonicalArtifacts = artifacts.map((artifact) => ({ ...artifact, path: canonicalVerifierPath(artifact.path) }));
  if (verifier?.validateCross) {
    verifier.validateCross(canonicalArtifacts);
  } else {
    // Legacy behavior: the closure enforcement ran for any capture carrying both
    // research artifacts, regardless of whether the caller knew the role.
    validateResearchCitationClosure(canonicalArtifacts);
  }
  return artifacts;
}

/** The HTTP layer derives this key only after resolving an owned run's manifest. */
export function deliverableStorageKey(sandboxId: string, sha256: string, index: number): string {
  if (!sandboxId || !/^[a-f0-9]{64}$/.test(sha256) || !Number.isInteger(index) || index < 0 || index >= 8) {
    throw new Error("Invalid deliverable storage identity.");
  }
  return `run-deliverables/${encodeURIComponent(sandboxId)}/${index}-${sha256}`;
}

/** Bodies stay in private object storage; run/transcript envelopes carry metadata only. */
export async function persistRunDeliverables(
  env: Pick<Env, "ATTACHMENTS">,
  sandboxId: string,
  artifacts: readonly RunResultArtifact[],
): Promise<RunDeliverable[]> {
  if (artifacts.length === 0) return [];
  if (!env.ATTACHMENTS || typeof env.ATTACHMENTS.put !== "function") {
    throw new Error("Deliverable storage is not configured.");
  }
  // Recheck at the durable boundary: a caller cannot supply forged hashes,
  // byte counts, MIME types, or over-cap bodies as supposedly verified data.
  const verified = await verifyExpectedDeliverables(
    artifacts.map((artifact) => artifact.path),
    artifacts.map((artifact) => ({ path: artifact.path, content: artifact.content, encoding: artifact.encoding ?? "utf8" })),
  );
  for (let index = 0; index < verified.length; index++) {
    const checked = verified[index]!;
    const provided = artifacts[index]!;
    if (checked.sha256 !== provided.sha256 || checked.bytes !== provided.bytes || checked.mediaType !== provided.mediaType) {
      throw new Error(`Deliverable ${checked.path} metadata does not match its captured bytes.`);
    }
  }
  const metadata: RunDeliverable[] = [];
  for (const [index, artifact] of verified.entries()) {
    const { content, encoding, ...item } = artifact;
    const body = encoding === "base64" ? base64Bytes(content)! : content;
    const stored = await env.ATTACHMENTS.put(deliverableStorageKey(sandboxId, artifact.sha256, index), body, {
      httpMetadata: { contentType: artifact.mediaType },
    });
    if (!stored) throw new Error(`Deliverable ${artifact.path} could not be stored.`);
    metadata.push(item);
  }
  return metadata;
}
