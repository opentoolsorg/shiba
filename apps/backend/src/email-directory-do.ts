/**
 * EmailDirectory Durable Object: the global routing index for per-employee
 * addresses. It stores only enabled claims. Disabling deletes the row, so an
 * unknown address and a disabled address have the same negative lookup result.
 * The D1 custom-agent config remains the behavior source of truth; this index
 * answers only "which employee claim, if any, owns this recipient right now".
 */
import type { Env } from "./env.js";
import { InputError } from "./security.js";

export const EMAIL_DIRECTORY_NAME = "__email_directory__";
const ROUTE = "/internal/email-directory";
const ADDRESS_RE = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export interface EmailDirectoryEntry {
  address: string;
  orgId: string;
  agentId: string;
  createdAt: number;
  updatedAt: number;
}

export function normalizeEmployeeEmailAddress(raw: string): string | null {
  const address = raw.trim().toLowerCase();
  return ADDRESS_RE.test(address) ? address : null;
}

export function emailDirectoryStub(env: Env): DurableObjectStub {
  if (!env.EmailDirectory) throw new Error("EmailDirectory binding unavailable.");
  return env.EmailDirectory.get(env.EmailDirectory.idFromName(EMAIL_DIRECTORY_NAME));
}

function rowToEntry(row: Record<string, unknown> | undefined): EmailDirectoryEntry | null {
  if (!row || typeof row.address !== "string" || typeof row.org_id !== "string" || typeof row.agent_id !== "string") return null;
  return {
    address: row.address,
    orgId: row.org_id,
    agentId: row.agent_id,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export async function lookupEmployeeEmail(env: Env, address: string): Promise<EmailDirectoryEntry | null> {
  const normalized = normalizeEmployeeEmailAddress(address);
  if (!normalized) return null;
  const response = await emailDirectoryStub(env).fetch(new Request(`${"https://internal"}${ROUTE}/addresses/${encodeURIComponent(normalized)}`));
  if (!response.ok) throw new Error(`Email directory lookup failed (${response.status}).`);
  const body = await response.json() as { entry?: EmailDirectoryEntry | null };
  return body.entry ?? null;
}

/** Atomically claim an address for one employee; 409 means another employee owns it. */
export async function claimEmployeeEmail(env: Env, input: { address: string; orgId: string; agentId: string }): Promise<EmailDirectoryEntry> {
  const response = await emailDirectoryStub(env).fetch(new Request(`${"https://internal"}${ROUTE}/addresses/${encodeURIComponent(input.address)}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ orgId: input.orgId, agentId: input.agentId }),
  }));
  if (response.status === 409) throw new Error("email_address_taken");
  if (!response.ok) throw new Error(`Email directory claim failed (${response.status}).`);
  return (await response.json() as { entry: EmailDirectoryEntry }).entry;
}

/** Release only when the current row still belongs to this employee. */
export async function releaseEmployeeEmail(env: Env, input: { address: string; orgId: string; agentId: string }): Promise<void> {
  const response = await emailDirectoryStub(env).fetch(new Request(`${"https://internal"}${ROUTE}/addresses/${encodeURIComponent(input.address)}`, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ orgId: input.orgId, agentId: input.agentId }),
  }));
  if (!response.ok) throw new Error(`Email directory release failed (${response.status}).`);
}

export class EmailDirectory {
  constructor(private readonly ctx: DurableObjectState, private readonly env: Env) {
    // SQLite DDL is synchronous and idempotent; every instance must have the
    // table before its first routed claim/lookup.
    ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS email_directory (
        address TEXT PRIMARY KEY,
        org_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
    ).toArray();
  }

  private entry(address: string): EmailDirectoryEntry | null {
    const rows = this.ctx.storage.sql.exec(
      `SELECT * FROM email_directory WHERE address = ?`, address,
    ).toArray() as unknown as Record<string, unknown>[];
    return rowToEntry(rows[0]);
  }

  private async json(request: Request): Promise<Record<string, unknown>> {
    try {
      const value: unknown = await request.json();
      if (!isRecord(value)) throw new Error();
      return value;
    } catch {
      throw new InputError("Request body must be a JSON object.");
    }
  }

  async fetch(request: Request): Promise<Response> {
    try {
      const url = new URL(request.url);
      const match = url.pathname.match(/^\/internal\/email-directory\/addresses\/(.+)$/);
      if (!match) return Response.json({ error: "not_found" }, { status: 404 });
      let address: string | null = null;
      try { address = normalizeEmployeeEmailAddress(decodeURIComponent(match[1] ?? "")); } catch { address = null; }
      if (!address) return Response.json({ error: "invalid_address" }, { status: 400 });

      if (request.method === "GET") {
        return Response.json({ entry: this.entry(address) });
      }
      if (request.method === "PUT") {
        const body = await this.json(request);
        const orgId = typeof body.orgId === "string" ? body.orgId : "";
        const agentId = typeof body.agentId === "string" ? body.agentId : "";
        if (!orgId || !agentId || orgId.length > 160 || agentId.length > 160) return Response.json({ error: "invalid_owner" }, { status: 400 });
        const now = Date.now();
        const claimed = this.ctx.storage.transactionSync(() => {
          const existing = this.entry(address);
          if (existing && (existing.orgId !== orgId || existing.agentId !== agentId)) return false;
          if (existing) {
            this.ctx.storage.sql.exec(`UPDATE email_directory SET updated_at = ? WHERE address = ?`, now, address).toArray();
          } else {
            this.ctx.storage.sql.exec(
              `INSERT INTO email_directory (address, org_id, agent_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
              address, orgId, agentId, now, now,
            ).toArray();
          }
          return true;
        });
        if (!claimed) return Response.json({ error: "address_taken" }, { status: 409 });
        return Response.json({ entry: this.entry(address) });
      }
      if (request.method === "DELETE") {
        const body = await this.json(request);
        this.ctx.storage.sql.exec(
          `DELETE FROM email_directory WHERE address = ? AND org_id = ? AND agent_id = ?`,
          address, String(body.orgId ?? ""), String(body.agentId ?? ""),
        ).toArray();
        return Response.json({ ok: true });
      }
      return Response.json({ error: "method_not_allowed" }, { status: 405 });
    } catch (error) {
      if (error instanceof InputError) return Response.json({ error: error.message }, { status: 400 });
      throw error;
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
