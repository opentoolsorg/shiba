import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";
import { completeMultipartUpload, createMultipartUploadSession, uploadPart } from "../src/files/files-uploads.js";

function r2Fixture() {
  const parts = new Map<number, Uint8Array>();
  const objects = new Map<string, Uint8Array>();
  return {
    objects,
    bucket: {
      async createMultipartUpload(key: string) {
        const uploadId = "upload-fixture";
        const api = {
          key,
          uploadId,
          uploadPart: async (partNumber: number, body: ArrayBuffer | Uint8Array) => {
            const bytes = body instanceof Uint8Array ? body : new Uint8Array(body);
            parts.set(partNumber, bytes);
            return { etag: `"etag-${partNumber}"`, partNumber };
          },
          complete: async (uploadedParts: Array<{ partNumber: number; etag: string }>) => {
            const merged = uploadedParts.flatMap((part) => [...(parts.get(part.partNumber) ?? [])]);
            objects.set(key, Uint8Array.from(merged));
            return { key, size: merged.length };
          },
        };
        return api;
      },
      resumeMultipartUpload(key: string, uploadId: string) {
        return {
          key,
          uploadId,
          uploadPart: async (partNumber: number, body: ArrayBuffer | Uint8Array) => {
            const bytes = body instanceof Uint8Array ? body : new Uint8Array(body);
            parts.set(partNumber, bytes);
            return { etag: `"etag-${partNumber}"`, partNumber };
          },
          complete: async (uploadedParts: Array<{ partNumber: number; etag: string }>) => {
            const merged = uploadedParts.flatMap((part) => [...(parts.get(part.partNumber) ?? [])]);
            objects.set(key, Uint8Array.from(merged));
            return { key, size: merged.length };
          },
        };
      },
      async get(key: string) {
        const bytes = objects.get(key);
        return bytes ? { arrayBuffer: async () => bytes.buffer, size: bytes.byteLength } : null;
      },
      async head(key: string) {
        const bytes = objects.get(key);
        return bytes ? { size: bytes.byteLength } : null;
      },
      async put(key: string, value: Uint8Array) { objects.set(key, value); return { key }; },
    } as unknown as R2Bucket,
  };
}

describe("multipart file uploads", () => {
  it("completes a session and stores bytes in FILES", async () => {
    const { database } = customAgentD1();
    const storage = r2Fixture();
    const env = {
      AGENT_AUDIT: database,
      FILES: storage.bucket,
      AI: {
        run: vi.fn(async (_model: string, input: { input?: string[] }) => ({
          data: (input.input ?? []).map((text) => ({ embedding: text.split("").map((c) => c.charCodeAt(0) % 7) })),
        })),
      },
      CONTEXT_VECTORS: { upsert: vi.fn(async () => {}), query: vi.fn(async () => ({ matches: [] })) },
    } as unknown as Env;
    const session = await createMultipartUploadSession(env, {
      workspaceId: "ws_test", scope: "personal", name: "brief.md", mime: "text/markdown", createdBy: "alice@example.test",
    });
    await uploadPart(env, session.sessionId, 1, new TextEncoder().encode("# Probe\n"));
    const result = await completeMultipartUpload(env, session.sessionId, [{ partNumber: 1, etag: '"etag-1"' }], "alice@example.test");
    expect(result.file.name).toBe("brief.md");
    expect(result.file.ingestion.state).toBe("pending");
    expect(storage.objects.size).toBeGreaterThan(0);
  });
  describe("MIME allow-list", () => {
    function beginEnv() {
      const { database } = customAgentD1();
      return { AGENT_AUDIT: database, FILES: r2Fixture().bucket } as unknown as Env;
    }
    const begin = (env: Env, name: string, mime: string) =>
      createMultipartUploadSession(env, { workspaceId: "ws_test", scope: "personal", name, mime, createdBy: "alice@example.test" });

    it.each([
      ["q4-sales.csv", "text/csv"],
      ["signin.png", "image/png"],
      ["photo.jpg", "image/jpeg"],
      ["anim.gif", "image/gif"],
      ["hero.webp", "image/webp"],
      ["notes.txt", "text/plain; charset=utf-8"],
    ])("accepts %s as %s", async (name, mime) => {
      await expect(begin(beginEnv(), name, mime)).resolves.toMatchObject({ uploadId: "upload-fixture" });
    });

    it.each(["application/vnd.ms-excel", "application/octet-stream", ""])(
      "treats a .csv sent as %j as text/csv",
      async (mime) => {
        const env = beginEnv();
        const session = await begin(env, "q4-sales.csv", mime);
        const row = await env.AGENT_AUDIT.prepare("SELECT mime FROM file_upload_sessions WHERE id=?")
          .bind(session.sessionId).first<{ mime: string }>();
        expect(row?.mime).toBe("text/csv");
      },
    );

    it.each([
      ["logo.svg", "image/svg+xml"],
      ["tool.exe", "application/x-msdownload"],
      ["run.sh", "application/x-sh"],
      ["app.js", "application/javascript"],
      ["data.xml", "application/xml"],
      ["sheet.xls", "application/vnd.ms-excel"],
      ["blob.bin", "application/octet-stream"],
    ])("still rejects %s (%s)", async (name, mime) => {
      await expect(begin(beginEnv(), name, mime)).rejects.toThrow("MIME type is not allowed.");
    });

    it("does not index image bytes as text", async () => {
      const { extractText } = await import("../src/knowledge/knowledge-ingestion.js");
      const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00]);
      await expect(extractText(png, "image/png", {} as Env)).resolves.toBe("");
    });
  });
});