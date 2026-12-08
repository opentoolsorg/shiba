// Seeds two bots and two documents in the local D1 through the Worker APIs.
type SeededFile = { id: string; name: string };
type SeedConfig = {
  name: string;
  instructions: string;
  harness: "opencode";
  expectedDeliverables: string[];
  libraryFileIds?: string[];
};
type SeededBot = { id: string; slug: string; version: number; config: SeedConfig };
type SeedRequest = Omit<RequestInit, "headers"> & { headers?: Record<string, string> };

const BASE = process.env.VERIFY_APP_URL ?? "http://localhost:8788";
const ORIGIN = "http://localhost:8788";
// Local dev identity: with no Access/better-auth configured, the dashboard is
// authenticated by this header, so seeding uses the same user the browser will.
const USER = "me@local.test";
const headers = (extra = {}) => ({
  origin: ORIGIN,
  "content-type": "application/json",
  "CF-Access-Authenticated-User-Email": USER,
  ...extra,
});

async function json<T = unknown>(path: string, init: SeedRequest = {}) {
  const response = await fetch(`${BASE}${path}`, { ...init, headers: { ...headers(), ...(init.headers ?? {}) } });
  const body: unknown = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${init.method ?? "GET"} ${path} -> ${response.status} ${JSON.stringify(body)}`);
  return body as T;
}

async function ensureFile(name: string, mime: string, bytes: Uint8Array<ArrayBuffer>, scope = "personal") {
  const existing = await json<{ files: SeededFile[] }>(`/api/files?scope=${scope}`);
  const found = existing.files.find((file) => file.name === name);
  if (found) return found;
  return upload(name, mime, bytes, scope);
}

async function ensureBot(slug: string, config: SeedConfig) {
  const listed = await json<{ agents: SeededBot[] }>("/api/custom-agents");
  const found = listed.agents.find((agent) => agent.slug === slug);
  if (!found) {
    const created = await json<{ agent: SeededBot }>("/api/custom-agents", { method: "POST", headers: headers(), body: JSON.stringify({ slug, config }) });
    return created.agent;
  }
  const updated = await json<{ agent: SeededBot }>(`/api/custom-agents/${encodeURIComponent(found.id)}`, {
    method: "PATCH",
    headers: headers(),
    body: JSON.stringify({ config, expectedVersion: found.version }),
  });
  return updated.agent;
}

async function upload(name: string, mime: string, bytes: Uint8Array<ArrayBuffer>, scope = "personal") {
  const begin = await json<{ session: { sessionId: string; partSize: number } }>("/api/files/uploads", {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ action: "begin", name, mime, scope, folderId: null }),
  });
  const { sessionId, partSize } = begin.session;
  const parts = [];
  for (let offset = 0, partNumber = 1; offset < bytes.length; offset += partSize, partNumber++) {
    const chunk = bytes.subarray(offset, Math.min(offset + partSize, bytes.length));
    const response = await fetch(
      `${BASE}/api/files/uploads?${new URLSearchParams({ scope, sessionId, partNumber: String(partNumber) })}`,
      { method: "POST", headers: headers({ "content-type": "application/octet-stream" }), body: chunk },
    );
    const body = await response.json() as { part: { etag: string } };
    if (!response.ok) throw new Error(`part ${partNumber} -> ${response.status} ${JSON.stringify(body)}`);
    parts.push({ partNumber, etag: body.part.etag });
  }
  await json("/api/files/uploads", {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ action: "complete", sessionId, parts }),
  });
  const listed = await json<{ files: SeededFile[] }>(`/api/files?scope=${scope}`);
  const created = listed.files.filter((file) => file.name === name).pop();
  if (!created) throw new Error(`uploaded ${name} but it is not listed`);
  return created;
}

const encoder = new TextEncoder();
const brief = encoder.encode(
  Array.from({ length: 40 }, (_, index) => `# Finding ${index + 1}\n\nCitation ${index + 1} for the competitor brief.\n`).join("\n"),
);
// A permitted upload whose extension the in-panel viewer cannot render.
const docx = new Uint8Array(2048).fill(7);

const briefFile = await ensureFile("brief.md", "text/markdown", brief);
const docxFile = await ensureFile("sources.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", docx);

const research = await ensureBot("research-bot", {
  name: "Research bot",
  instructions: "Write research briefs. Cite sources.",
  harness: "opencode",
  expectedDeliverables: ["out/brief.md"],
  libraryFileIds: [briefFile.id, docxFile.id],
});
const engineering = await ensureBot("engineering-bot", {
  name: "Engineering bot",
  instructions: "Review diffs and write tests.",
  harness: "opencode",
  expectedDeliverables: ["out/fix.md"],
});

console.log(JSON.stringify({
  researchId: research.id,
  researchVersion: research.version,
  engineeringId: engineering.id,
  briefFileId: briefFile.id,
  docxFileId: docxFile.id,
  libraryFileIds: research.config.libraryFileIds,
}, null, 2));
