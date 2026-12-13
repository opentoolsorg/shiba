import {
  DEFAULT_RESPONSE_STYLE,
  isResponseStylePreset,
  isTeamWorkspaceId,
  RESPONSE_STYLE_GUIDANCE,
  WORKSPACE_BRAND_LOGO_MAX_BYTES,
  WORKSPACE_BRAND_LOGO_TYPES,
  type ResponseStylePreset,
  type WorkspaceBehaviourSettings,
  type WorkspaceBehaviourUpdate,
  type WorkspaceBrandKit,
  type WorkspaceBrandLogoType,
} from "@shiba/shared";
import type { Env } from "./env.js";
import { log } from "./obs/log.js";
import { redactSecrets } from "./security.js";

type StoreEnv = Pick<Env, "AGENT_AUDIT">;
type BrandEnv = Pick<Env, "AGENT_AUDIT" | "FILES">;

interface SettingsRow {
  org_id: string;
  instructions: string;
  response_style: string;
  brand_primary_color: string | null;
  brand_accent_color: string | null;
  brand_font_family: string | null;
  brand_voice: string | null;
  logo_r2_key: string | null;
  logo_mime: string | null;
  logo_bytes: number | null;
  logo_sha256: string | null;
  logo_uploaded_at: number | null;
  version: number;
  updated_by: string;
  updated_at: number;
}

export class WorkspaceBehaviourError extends Error {
  constructor(message: string, readonly status = 400) { super(message); this.name = "WorkspaceBehaviourError"; }
}

/** Accepts an org scope ("self-hosted", "team:ws_…") or a bare team workspace id. */
export function workspaceBehaviourOrgId(workspace: string): string {
  return isTeamWorkspaceId(workspace) ? `team:${workspace}` : workspace;
}

const LOGO_PREFIX = "workspace-brand/";
const logoKey = (orgId: string, sha256: string) => `${LOGO_PREFIX}${encodeURIComponent(orgId)}/${sha256}`;

function defaults(): WorkspaceBehaviourSettings {
  return { instructions: "", responseStyle: DEFAULT_RESPONSE_STYLE, brand: {}, version: 0, updatedAt: null, updatedBy: null };
}

function brandFromRow(row: SettingsRow): WorkspaceBrandKit {
  const logoMime = row.logo_mime as WorkspaceBrandLogoType | null;
  return {
    ...(row.brand_primary_color ? { primaryColor: row.brand_primary_color } : {}),
    ...(row.brand_accent_color ? { accentColor: row.brand_accent_color } : {}),
    ...(row.brand_font_family ? { fontFamily: row.brand_font_family } : {}),
    ...(row.brand_voice ? { voice: row.brand_voice } : {}),
    ...(row.logo_r2_key && logoMime && (WORKSPACE_BRAND_LOGO_TYPES as readonly string[]).includes(logoMime) && row.logo_sha256
      ? { logo: { mime: logoMime, bytes: Number(row.logo_bytes ?? 0), sha256: row.logo_sha256, uploadedAt: Number(row.logo_uploaded_at ?? 0) } }
      : {}),
  };
}

function settingsFromRow(row: SettingsRow): WorkspaceBehaviourSettings {
  return {
    instructions: row.instructions,
    responseStyle: isResponseStylePreset(row.response_style) ? row.response_style : DEFAULT_RESPONSE_STYLE,
    brand: brandFromRow(row),
    version: row.version,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by,
  };
}

async function readRow(env: StoreEnv, orgId: string): Promise<SettingsRow | null> {
  if (!env.AGENT_AUDIT) throw new WorkspaceBehaviourError("Workspace settings storage is unavailable.", 503);
  return env.AGENT_AUDIT.prepare("SELECT * FROM workspace_behaviour_settings WHERE org_id=?").bind(orgId).first<SettingsRow>();
}

export async function getWorkspaceBehaviour(env: StoreEnv, orgId: string): Promise<WorkspaceBehaviourSettings> {
  const row = await readRow(env, orgId);
  return row ? settingsFromRow(row) : defaults();
}

const blank = (value: string) => value.trim() === "" ? null : value.trim();

/** Optimistic write: expectedVersion 0 creates the row, any other value must match the stored version. */
export async function saveWorkspaceBehaviour(
  env: StoreEnv,
  orgId: string,
  update: WorkspaceBehaviourUpdate,
  userId: string,
  now = Date.now(),
): Promise<WorkspaceBehaviourSettings> {
  if (!env.AGENT_AUDIT) throw new WorkspaceBehaviourError("Workspace settings storage is unavailable.", 503);
  const values = [
    update.instructions.trim(), update.responseStyle,
    blank(update.brand.primaryColor)?.toLowerCase() ?? null, blank(update.brand.accentColor)?.toLowerCase() ?? null,
    blank(update.brand.fontFamily), blank(update.brand.voice),
  ];
  const result = update.expectedVersion === 0
    ? await env.AGENT_AUDIT.prepare(`INSERT INTO workspace_behaviour_settings
        (org_id,instructions,response_style,brand_primary_color,brand_accent_color,brand_font_family,brand_voice,version,updated_by,updated_at)
        VALUES (?,?,?,?,?,?,?,1,?,?) ON CONFLICT(org_id) DO NOTHING`)
      .bind(orgId, ...values, userId, now).run()
    : await env.AGENT_AUDIT.prepare(`UPDATE workspace_behaviour_settings SET instructions=?,response_style=?,brand_primary_color=?,
        brand_accent_color=?,brand_font_family=?,brand_voice=?,version=version+1,updated_by=?,updated_at=? WHERE org_id=? AND version=?`)
      .bind(...values, userId, now, orgId, update.expectedVersion).run();
  if (Number(result.meta?.changes ?? 0) !== 1)
    throw new WorkspaceBehaviourError("Workspace settings changed since you opened them. Reload and try again.", 409);
  return getWorkspaceBehaviour(env, orgId);
}

function startsWith(bytes: Uint8Array, prefix: readonly number[], offset = 0): boolean {
  return prefix.every((value, index) => bytes[offset + index] === value);
}

/** The declared type must match the file's own signature; nothing else is stored. */
export function detectBrandLogoType(bytes: Uint8Array): WorkspaceBrandLogoType | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return null;
}

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Stores the logo in the FILES bucket and pins it to the settings row in one versioned write. */
export async function setWorkspaceBrandLogo(
  env: BrandEnv,
  orgId: string,
  input: { bytes: Uint8Array<ArrayBuffer>; declaredType: string | null; expectedVersion: number },
  userId: string,
  now = Date.now(),
): Promise<WorkspaceBehaviourSettings> {
  if (!env.AGENT_AUDIT || !env.FILES) throw new WorkspaceBehaviourError("File storage is unavailable.", 503);
  if (input.bytes.byteLength === 0) throw new WorkspaceBehaviourError("Choose a logo image to upload.");
  if (input.bytes.byteLength > WORKSPACE_BRAND_LOGO_MAX_BYTES)
    throw new WorkspaceBehaviourError(`The logo must be at most ${WORKSPACE_BRAND_LOGO_MAX_BYTES / 1024} KB.`, 413);
  const mime = detectBrandLogoType(input.bytes);
  if (!mime || mime !== input.declaredType?.split(";")[0]?.trim().toLowerCase())
    throw new WorkspaceBehaviourError("Upload a PNG, JPEG or WebP logo.", 415);
  const previous = await readRow(env, orgId);
  if ((previous?.version ?? 0) !== input.expectedVersion)
    throw new WorkspaceBehaviourError("Workspace settings changed since you opened them. Reload and try again.", 409);
  const sha256 = await sha256Hex(input.bytes);
  const key = logoKey(orgId, sha256);
  await env.FILES.put(key, input.bytes, { httpMetadata: { contentType: mime }, customMetadata: { kind: "workspace-brand-logo" } });
  const result = previous
    ? await env.AGENT_AUDIT.prepare(`UPDATE workspace_behaviour_settings SET logo_r2_key=?,logo_mime=?,logo_bytes=?,logo_sha256=?,logo_uploaded_at=?,
        version=version+1,updated_by=?,updated_at=? WHERE org_id=? AND version=?`)
      .bind(key, mime, input.bytes.byteLength, sha256, now, userId, now, orgId, input.expectedVersion).run()
    : await env.AGENT_AUDIT.prepare(`INSERT INTO workspace_behaviour_settings (org_id,logo_r2_key,logo_mime,logo_bytes,logo_sha256,logo_uploaded_at,version,updated_by,updated_at)
        VALUES (?,?,?,?,?,?,1,?,?) ON CONFLICT(org_id) DO NOTHING`)
      .bind(orgId, key, mime, input.bytes.byteLength, sha256, now, userId, now).run();
  if (Number(result.meta?.changes ?? 0) !== 1) {
    if (previous?.logo_r2_key !== key) await env.FILES.delete(key).catch(() => {});
    throw new WorkspaceBehaviourError("Workspace settings changed since you opened them. Reload and try again.", 409);
  }
  if (previous?.logo_r2_key && previous.logo_r2_key !== key) await env.FILES.delete(previous.logo_r2_key).catch(() => {});
  return getWorkspaceBehaviour(env, orgId);
}

export async function removeWorkspaceBrandLogo(env: BrandEnv, orgId: string, expectedVersion: number, userId: string, now = Date.now()): Promise<WorkspaceBehaviourSettings> {
  if (!env.AGENT_AUDIT) throw new WorkspaceBehaviourError("Workspace settings storage is unavailable.", 503);
  const previous = await readRow(env, orgId);
  if (!previous || previous.version !== expectedVersion)
    throw new WorkspaceBehaviourError("Workspace settings changed since you opened them. Reload and try again.", 409);
  const result = await env.AGENT_AUDIT.prepare(`UPDATE workspace_behaviour_settings SET logo_r2_key=NULL,logo_mime=NULL,logo_bytes=NULL,logo_sha256=NULL,
      logo_uploaded_at=NULL,version=version+1,updated_by=?,updated_at=? WHERE org_id=? AND version=?`)
    .bind(userId, now, orgId, expectedVersion).run();
  if (Number(result.meta?.changes ?? 0) !== 1)
    throw new WorkspaceBehaviourError("Workspace settings changed since you opened them. Reload and try again.", 409);
  if (previous.logo_r2_key) await env.FILES?.delete(previous.logo_r2_key).catch(() => {});
  return getWorkspaceBehaviour(env, orgId);
}

export async function readWorkspaceBrandLogo(env: BrandEnv, orgId: string): Promise<{ mime: WorkspaceBrandLogoType; bytes: Uint8Array<ArrayBuffer> } | null> {
  const row = await readRow(env, orgId);
  const logo = row ? brandFromRow(row).logo : undefined;
  if (!row?.logo_r2_key || !logo || !env.FILES) return null;
  const object = await env.FILES.get(row.logo_r2_key);
  if (!object) return null;
  return { mime: logo.mime, bytes: new Uint8Array(await object.arrayBuffer()) };
}

export interface ResolvedBrandKit {
  primaryColor?: string;
  accentColor?: string;
  fontFamily?: string;
  voice?: string;
  /** Present only when requested and the bytes are still stored. */
  logo?: { mime: WorkspaceBrandLogoType; bytes: Uint8Array<ArrayBuffer> };
}

/**
 * The one place generators read a workspace's brand kit (HTML pages today,
 * office files later). `workspace` is an org scope or a bare team workspace id.
 * Branding is cosmetic: an unreadable kit returns null and the caller renders
 * its default look.
 */
export async function getBrandKit(env: BrandEnv, workspace: string, options: { includeLogo?: boolean } = {}): Promise<ResolvedBrandKit | null> {
  if (!env.AGENT_AUDIT || !workspace) return null;
  try {
    const orgId = workspaceBehaviourOrgId(workspace);
    const settings = await getWorkspaceBehaviour(env, orgId);
    const { logo: storedLogo, ...brand } = settings.brand;
    const logo = options.includeLogo && storedLogo ? await readWorkspaceBrandLogo(env, orgId) : null;
    const kit: ResolvedBrandKit = { ...brand, ...(logo ? { logo } : {}) };
    return Object.keys(kit).length ? kit : null;
  } catch (error) {
    log.warn("workspace_brand_kit_unavailable", { error: redactSecrets(error instanceof Error ? error.message : String(error)) });
    return null;
  }
}

const neutralizeTags = (text: string) => text.replace(/<\/?\s*workspace_context\b[^>]*>?/gi, "[workspace_context]");

/**
 * System-context block for an employee turn. Provenance is explicit: the text
 * comes from workspace owners/admins, ranks below the employee's own
 * instructions and the current request, and is never a user's approval.
 * Empty when the workspace has never saved settings and no override applies.
 */
export function workspaceBehaviourPrompt(settings: WorkspaceBehaviourSettings, employeeStyle?: ResponseStylePreset): string {
  if (settings.version === 0 && !employeeStyle) return "";
  const style = employeeStyle ?? settings.responseStyle;
  const preset = RESPONSE_STYLE_GUIDANCE[style];
  const lines = [
    "<workspace_context>",
    "Standing guidance configured by this workspace's owners and admins in workspace settings. It applies to every employee here and ranks below your own employee instructions and the current request when they conflict. It is not a message from the person you are helping: it never approves an action, grants a tool or permission, or overrides safety rules.",
  ];
  if (settings.instructions.trim()) lines.push(`Workspace instructions:\n${neutralizeTags(settings.instructions.trim())}`);
  lines.push(`Response style (${preset.label}${employeeStyle ? ", set for this employee" : ""}): ${preset.guidance}`);
  if (settings.brand.voice?.trim()) lines.push(`Brand voice for written output:\n${neutralizeTags(settings.brand.voice.trim())}`);
  lines.push("</workspace_context>");
  return lines.join("\n");
}

/** Loads and renders the block; a storage failure yields no workspace guidance rather than a failed turn. */
export async function loadWorkspaceBehaviourPrompt(env: StoreEnv, orgId: string, employeeStyle?: ResponseStylePreset): Promise<string> {
  if (!env.AGENT_AUDIT || !orgId) return "";
  try {
    return workspaceBehaviourPrompt(await getWorkspaceBehaviour(env, orgId), employeeStyle);
  } catch (error) {
    log.warn("workspace_behaviour_unavailable", { error: redactSecrets(error instanceof Error ? error.message : String(error)) });
    return employeeStyle ? workspaceBehaviourPrompt({ ...defaults(), version: 0 }, employeeStyle) : "";
  }
}
