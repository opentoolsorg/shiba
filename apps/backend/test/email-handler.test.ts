import { DatabaseSync } from "node:sqlite";
import { fakeSqlStorage } from "./fixtures/do-sql-storage.js";
import PostalMime, { addressParser } from "postal-mime";
import { describe, expect, it, vi } from "vitest";

const emailTaskIntake = vi.hoisted(() => vi.fn(async () => ({ status: "queued", approvalId: "a1" })));
vi.mock("../src/email-tasks.js", () => ({ handleEmailTaskRequest: emailTaskIntake }));
import {
  handleInboundEmail,
  inboundEmailStats,
  PARSE_FAILED_FLAG,
  resetInboundEmailStats,
} from "../src/email-handler.js";
import type { Env } from "../src/env.js";
import { MAILBOX_DIRECTORY_NAME, Mailbox } from "../src/mailbox-do.js";
import { EmailDirectory } from "../src/email-directory-do.js";
import type { StoredAttachment, StoredEmail } from "../src/mailbox-store.js";

/**
 * Pure-boundary harness: the handler's only seams are `env.Mailbox` (real
 * `Mailbox` DOs faked over `node:sqlite`, like mailbox-do.test.ts) and
 * `env.ATTACHMENTS` (an in-memory R2 bucket). Synthetic RFC822 strings go in
 * as `ForwardableEmailMessage` fakes — no workerd, no network.
 */

const REGISTERED = "agent@shiba.dev";

interface FakeR2Object {
  key: string;
  content: Uint8Array;
  httpMetadata?: { contentType?: string };
  customMetadata?: Record<string, string>;
}

type FakeStub = { fetch: (r: Request) => Promise<Response> };

function makeEnv(): Env & { r2: Map<string, FakeR2Object>; stubs: Map<string, FakeStub> } {
  const stubs = new Map<string, FakeStub>();
  const r2 = new Map<string, FakeR2Object>();
  const env = {
    Mailbox: {
      idFromName: (name: string) => ({ name }),
      get: (id: { name?: string }) => {
        const name = id.name ?? "";
        let stub = stubs.get(name);
        if (!stub) {
          const db = new DatabaseSync(":memory:");
          const ctx = {
            id: { name },
            storage: fakeSqlStorage(db),
            blockConcurrencyWhile: async (fn: () => Promise<unknown>) => fn(),
            waitUntil: () => {},
          };
          const obj = new Mailbox(ctx as unknown as DurableObjectState, env as unknown as Env);
          stub = { fetch: (request: Request) => obj.fetch(request) };
          stubs.set(name, stub);
        }
        return stub;
      },
    },
    ATTACHMENTS: {
      put: async (key: string, value: unknown, opts?: FakeR2Object) => {
        const bytes =
          value instanceof ArrayBuffer
            ? new Uint8Array(value)
            : ArrayBuffer.isView(value)
              ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
              : new TextEncoder().encode(String(value));
        r2.set(key, { key, content: bytes, httpMetadata: opts?.httpMetadata, customMetadata: opts?.customMetadata });
      },
      get: async (key: string) => r2.get(key) ?? null,
      delete: async (key: string) => {
        r2.delete(key);
      },
    },
  };
  const typed = env as unknown as Env & {
    r2: Map<string, FakeR2Object>;
    stubs: Map<string, FakeStub>;
  };
  typed.r2 = r2;
  typed.stubs = stubs;
  return typed;
}

interface FakeMessage {
  message: ForwardableEmailMessage;
  rejectReason: () => string | undefined;
}

function makeMessage(raw: string | ReadableStream<Uint8Array>, over: { to?: string; from?: string; headers?: Record<string, string> } = {}): FakeMessage {
  const bytes = typeof raw === "string" ? new TextEncoder().encode(raw) : null;
  let rejected: string | undefined;
  const message = {
    from: over.from ?? "sender@example.com",
    to: over.to ?? REGISTERED,
    raw: typeof raw === "string" ? new ReadableStream({ start: (c) => { c.enqueue(bytes!); c.close(); } }) : raw,
    rawSize: bytes?.byteLength ?? 0,
    headers: new Headers(over.headers ?? {}),
    setReject: (reason: string) => { rejected = reason; },
    forward: async () => ({}),
    reply: async () => ({}),
  } as unknown as ForwardableEmailMessage;
  return { message, rejectReason: () => rejected };
}

async function registerMailbox(env: Env, address = REGISTERED): Promise<void> {
  const res = await (env.Mailbox.get(env.Mailbox.idFromName("__directory__")) as unknown as {
    fetch: (r: Request) => Promise<Response>;
  }).fetch(
    new Request("https://internal/internal/mailbox/mailboxes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address }),
    }),
  );
  if (!res.ok) throw new Error(`register failed: ${res.status}`);
}

async function listEmails(env: Env, address = REGISTERED): Promise<StoredEmail[]> {
  const res = await (env.Mailbox.get(env.Mailbox.idFromName(address)) as unknown as {
    fetch: (r: Request) => Promise<Response>;
  }).fetch(new Request("https://internal/internal/mailbox/emails"));
  return ((await res.json()) as { emails: StoredEmail[] }).emails;
}

async function getEmailDetail(
  env: Env,
  id: string,
  address = REGISTERED,
): Promise<{ email: StoredEmail; attachments: StoredAttachment[] }> {
  const res = await (env.Mailbox.get(env.Mailbox.idFromName(address)) as unknown as {
    fetch: (r: Request) => Promise<Response>;
  }).fetch(new Request(`https://internal/internal/mailbox/emails/${id}`));
  return (await res.json()) as { email: StoredEmail; attachments: StoredAttachment[] };
}

function rfc822(headers: Record<string, string>, body = ""): string {
  return `${Object.entries(headers).map(([k, v]) => `${k}: ${v}`).join("\n")}\n\n${body}`;
}

describe("handleInboundEmail", () => {

  it("preserves operator-managed legacy mailboxes on the employee domain", async () => {
    resetInboundEmailStats();
    const env = makeEnv();
    env.EMPLOYEE_EMAIL_DOMAIN = "shiba.dev";
    const db = new DatabaseSync(":memory:");
    const ctx = {
      id: { name: "__email_directory__" },
      storage: fakeSqlStorage(db),
      blockConcurrencyWhile: async (fn: () => Promise<unknown>) => fn(),
      waitUntil: () => {},
    };
    const directoryObject = new EmailDirectory(ctx as unknown as DurableObjectState, env);
    const directory = { fetch: (request: Request) => directoryObject.fetch(request) };
    env.EmailDirectory = {
      idFromName: (name: string) => ({ name }),
      get: () => directory,
    } as unknown as DurableObjectNamespace;
    await registerMailbox(env);
    const { message, rejectReason } = makeMessage(
      rfc822({ From: "pal@example.com", To: REGISTERED, Subject: "Legacy inbox", "Message-ID": "<legacy@example.com>" }, "still delivered"),
    );
    await handleInboundEmail(message, env);
    expect(rejectReason()).toBeUndefined();
    expect((await listEmails(env))[0]).toMatchObject({ subject: "Legacy inbox" });
  });

  it("rejects + counts mail to an unregistered recipient without storing", async () => {
    resetInboundEmailStats();
    const env = makeEnv();
    await registerMailbox(env);
    const { message, rejectReason } = makeMessage(rfc822({ Subject: "hi" }), { to: "nobody@shiba.dev" });
    await handleInboundEmail(message, env);
    expect(rejectReason()).toBe("Unknown address");
    expect(inboundEmailStats().unregisteredDrops).toBe(1);
    expect(await listEmails(env)).toHaveLength(0);
  });

  it("stores a registered inbound email with subject/text/from", async () => {
    resetInboundEmailStats();
    const env = makeEnv();
    await registerMailbox(env);
    const { message, rejectReason } = makeMessage(
      rfc822({ From: "Friend <pal@example.com>", To: REGISTERED, Subject: "Deploy report", "Message-ID": "<m1@example.com>" }, "the deploy finished at noon"),
    );
    await handleInboundEmail(message, env);
    expect(rejectReason()).toBeUndefined();
    const emails = await listEmails(env);
    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({
      direction: "inbound",
      from_addr: "pal@example.com",
      to_addr: REGISTERED,
      subject: "Deploy report",
      status: "unread",
    });
    expect(emails[0]?.body_text?.trim()).toBe("the deploy finished at noon");
    expect(inboundEmailStats().stored).toBe(1);
  });

  it("decodes multipart/alternative with a base64 text part", async () => {
    const env = makeEnv();
    await registerMailbox(env);
    const raw =
      `From: a@example.com\nTo: ${REGISTERED}\nSubject: b64test\nMIME-Version: 1.0\n` +
      `Content-Type: multipart/alternative; boundary=x\n\n` +
      `--x\nContent-Type: text/plain; charset=utf-8\nContent-Transfer-Encoding: base64\n\naGVsbG8gd29ybGQ=\n\n` +
      `--x\nContent-Type: text/html; charset=utf-8\n\n<p>hi</p>\n\n--x--\n`;
    await handleInboundEmail(makeMessage(raw).message, env);
    const [email] = await listEmails(env);
    expect(email?.body_text).toBe("hello world");
    expect(email?.body_html).toContain("<p>hi</p>");
    expect(email?.subject).toBe("b64test");
  });

  it("stores a '(no subject)' placeholder when Subject is missing", async () => {
    const env = makeEnv();
    await registerMailbox(env);
    await handleInboundEmail(makeMessage(rfc822({ From: "a@example.com", To: REGISTERED }, "body only")).message, env);
    const [email] = await listEmails(env);
    expect(email?.subject).toBe("(no subject)");
    expect(email?.body_text).toContain("body only");
  });

  it("threads a reply onto the original via In-Reply-To", async () => {
    const env = makeEnv();
    await registerMailbox(env);
    await handleInboundEmail(
      makeMessage(rfc822({ From: "a@example.com", To: REGISTERED, Subject: "question?", "Message-ID": "<orig@x>" }, "first")).message,
      env,
    );
    // A divergent subject rules out the subject-normalization fallback —
    // this pair threads only if the In-Reply-To message-id lookup hits.
    await handleInboundEmail(
      makeMessage(rfc822({ From: "b@example.com", To: REGISTERED, Subject: "totally different topic", "Message-ID": "<reply@x>", "In-Reply-To": "<orig@x>" }, "second")).message,
      env,
    );
    const emails = await listEmails(env);
    expect(emails).toHaveLength(2);
    expect(emails[0]?.thread_id).toBe(emails[1]?.thread_id);
  });

  it("normalizes a display-name recipient before the registry check", async () => {
    const env = makeEnv();
    await registerMailbox(env);
    const { message, rejectReason } = makeMessage(rfc822({ Subject: "hi" }), { to: " Agent <Agent@Shiba.dev> " });
    await handleInboundEmail(message, env);
    expect(rejectReason()).toBeUndefined();
    expect(await listEmails(env)).toHaveLength(1);
  });

  it("captures attachments into R2 keyed emailId/part-N plus a manifest row", async () => {
    const env = makeEnv();
    await registerMailbox(env);
    const raw =
      `From: a@example.com\nTo: ${REGISTERED}\nSubject: with file\nMIME-Version: 1.0\n` +
      `Content-Type: multipart/mixed; boundary=y\n\n` +
      `--y\nContent-Type: text/plain; charset=utf-8\n\nsee attached\n\n` +
      `--y\nContent-Type: text/csv; name="data.csv"\nContent-Disposition: attachment; filename="data.csv"\nContent-Transfer-Encoding: base64\n\nY29sMSxjb2wyCjEsMgo=\n\n--y--\n`;
    await handleInboundEmail(makeMessage(raw).message, env);
    const [email] = await listEmails(env);
    expect(email).toBeTruthy();
    const obj = env.r2.get(`${email!.id}/part-0`);
    expect(obj).toBeTruthy();
    expect(new TextDecoder().decode(obj!.content)).toBe("col1,col2\n1,2\n");
    // Filename stays out of customMetadata (non-Latin-1 names would fail
    // the put); the manifest row below is the durable record of it.
    expect(obj!.customMetadata?.filename).toBeUndefined();
    expect(obj!.customMetadata?.mimeType).toBe("text/csv");
    expect(obj!.httpMetadata?.contentType).toContain("text/csv");
    // The manifest row is what consumers (get_email, InboxTab) read — no
    // R2 list + HEAD needed to learn a part's name, type, size, or key.
    const { attachments } = await getEmailDetail(env, email!.id);
    expect(attachments).toEqual([
      {
        part_id: "part-0",
        filename: "data.csv",
        mime_type: "text/csv",
        size: "col1,col2\n1,2\n".length,
        content_id: null,
        r2_key: `${email!.id}/part-0`,
      },
    ]);
  });

  it("throws when an attachment body's R2 put fails — nothing stored, landed parts cleaned", async () => {
    resetInboundEmailStats();
    const env = makeEnv();
    await registerMailbox(env);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const realPut = env.ATTACHMENTS.put.bind(env.ATTACHMENTS);
    // part-0 lands, part-1 fails: the landed body must not orphan.
    env.ATTACHMENTS.put = (async (key: string, ...rest: unknown[]) => {
      if (key.endsWith("/part-1")) throw new Error("r2 unavailable");
      return (realPut as (...args: unknown[]) => Promise<unknown>)(key, ...rest);
    }) as typeof env.ATTACHMENTS.put;
    try {
      const raw =
        `From: a@example.com\nTo: ${REGISTERED}\nSubject: with file\nMIME-Version: 1.0\n` +
        `Content-Type: multipart/mixed; boundary=y\n\n` +
        `--y\nContent-Type: text/plain; charset=utf-8\n\nsee attached\n\n` +
        `--y\nContent-Type: text/csv; name="a.csv"\nContent-Disposition: attachment; filename="a.csv"\nContent-Transfer-Encoding: base64\n\nY29sMSxjbGwyCjEsMgo=\n\n` +
        `--y\nContent-Type: text/csv; name="b.csv"\nContent-Disposition: attachment; filename="b.csv"\nContent-Transfer-Encoding: base64\n\nY29sMSxjbGwyCjEsMgo=\n\n--y--\n`;
      const { message, rejectReason } = makeMessage(raw);
      await expect(handleInboundEmail(message, env)).rejects.toThrow("Attachment body write failed");
      // A thrown delivery is retried, never acked minus an attachment.
      expect(rejectReason()).toBeUndefined();
      expect(inboundEmailStats().stored).toBe(0);
      expect(await listEmails(env)).toHaveLength(0);
      expect(env.r2.size).toBe(0);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("inbound_email_attachment_write_failed"),
      );
    } finally {
      warn.mockRestore();
    }
  });

  it("dedups an at-least-once redelivery by Message-ID and cleans up duplicate bodies", async () => {
    resetInboundEmailStats();
    const env = makeEnv();
    await registerMailbox(env);
    const raw =
      `From: a@example.com\nTo: ${REGISTERED}\nSubject: report\nMessage-ID: <dup@example.com>\nMIME-Version: 1.0\n` +
      `Content-Type: multipart/mixed; boundary=y\n\n` +
      `--y\nContent-Type: text/plain; charset=utf-8\n\nsee attached\n\n` +
      `--y\nContent-Type: text/csv; name="data.csv"\nContent-Disposition: attachment; filename="data.csv"\nContent-Transfer-Encoding: base64\n\nY29sMSxjbGwyCjEsMgo=\n\n--y--\n`;
    await handleInboundEmail(makeMessage(raw).message, env);
    await handleInboundEmail(makeMessage(raw).message, env);
    const emails = await listEmails(env);
    expect(emails).toHaveLength(1);
    expect(inboundEmailStats().stored).toBe(1);
    expect(inboundEmailStats().duplicates).toBe(1);
    // Only the first delivery's objects remain — the redelivery's duplicate
    // bodies (written under a fresh id before the dedup was known) are gone.
    expect([...env.r2.keys()]).toEqual([`${emails[0]!.id}/part-0`]);
  });

  it("throws on a 5xx store write so the delivery is retried, not bounced", async () => {
    resetInboundEmailStats();
    const env = makeEnv();
    await registerMailbox(env);
    // The directory answers normally (registered) but the per-address mail
    // stub 500s — transient faults fail the delivery transiently so Email
    // Routing redelivers instead of bouncing a deliverable recipient.
    env.stubs.set(REGISTERED, {
      fetch: async () => new Response("broken", { status: 500 }),
    });
    const { message, rejectReason } = makeMessage(
      rfc822({ From: "a@example.com", To: REGISTERED, Subject: "x" }),
    );
    await expect(handleInboundEmail(message, env)).rejects.toThrow("Mailbox store failed");
    expect(rejectReason()).toBeUndefined();
    expect(inboundEmailStats().stored).toBe(0);
  });

  it("rejects a registered recipient when the store write fails fatally", async () => {
    resetInboundEmailStats();
    const env = makeEnv();
    await registerMailbox(env);
    // A 4xx means the record itself was refused — redelivery returns the
    // same verdict, so the bounce reports the drop to the sender's MTA.
    env.stubs.set(REGISTERED, {
      fetch: async () => new Response("bad input", { status: 400 }),
    });
    const { message, rejectReason } = makeMessage(
      rfc822({ From: "a@example.com", To: REGISTERED, Subject: "x" }),
    );
    await handleInboundEmail(message, env);
    expect(rejectReason()).toBe("Mailbox storage failed");
    expect(inboundEmailStats().stored).toBe(0);
  });

  it("throws on a dead store stub for redelivery — and still cleans the orphan bodies", async () => {
    resetInboundEmailStats();
    const env = makeEnv();
    await registerMailbox(env);
    // The stub throws rather than answering — a transient fault that must
    // redeliver, and the written part body still gets cleaned before the
    // throw, or it would orphan once the replay dedups away. The real stub
    // is kept so the store's emptiness can be checked afterward.
    const realStub = env.Mailbox.get(env.Mailbox.idFromName(REGISTERED));
    env.stubs.set(REGISTERED, {
      fetch: async () => {
        throw new Error("do unreachable");
      },
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const raw =
        `From: a@example.com\nTo: ${REGISTERED}\nSubject: with file\nMIME-Version: 1.0\n` +
        `Content-Type: multipart/mixed; boundary=y\n\n` +
        `--y\nContent-Type: text/plain; charset=utf-8\n\nsee attached\n\n` +
        `--y\nContent-Type: text/csv; name="data.csv"\nContent-Disposition: attachment; filename="data.csv"\nContent-Transfer-Encoding: base64\n\nY29sMSxjbGwyCjEsMgo=\n\n--y--\n`;
      const { message, rejectReason } = makeMessage(raw);
      await expect(handleInboundEmail(message, env)).rejects.toThrow(
        "Mailbox store unreachable",
      );
      expect(rejectReason()).toBeUndefined();
      expect(inboundEmailStats().stored).toBe(0);
      // The part body was written, then deleted once the store failed —
      // nothing is left under an id no manifest row enumerates.
      expect(env.r2.size).toBe(0);
      const stored = await realStub.fetch(
        new Request("https://internal/internal/mailbox/emails"),
      );
      expect(((await stored.json()) as { emails: unknown[] }).emails).toHaveLength(0);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("inbound_email_store_failed"),
      );
    } finally {
      warn.mockRestore();
    }
  });

  it("throws on a directory lookup failure so the delivery is retried, not bounced", async () => {
    resetInboundEmailStats();
    const env = makeEnv();
    env.stubs.set(MAILBOX_DIRECTORY_NAME, {
      fetch: async () => new Response("broken", { status: 500 }),
    });
    const { message, rejectReason } = makeMessage(rfc822({ Subject: "x" }));
    // A lookup error is not a verdict on the address: the throw fails the
    // delivery transiently so Email Routing redelivers instead of bouncing
    // a possibly-registered recipient as "Unknown address".
    await expect(handleInboundEmail(message, env)).rejects.toThrow(
      "Mailbox directory lookup failed",
    );
    expect(rejectReason()).toBeUndefined();
    expect(inboundEmailStats().directoryErrors).toBe(1);
    expect(inboundEmailStats().unregisteredDrops).toBe(0);
  });

  it.each([
    {
      label: "quoted token JSON",
      error: 'Upstream "failure"\n{"access_token":"abcdefgh"}',
      redacted: 'Upstream "failure"\n{[redacted]}',
    },
    {
      label: "credential at the end of a string",
      error: 'Upstream "failure"\napi_key: abcdefgh',
      redacted: 'Upstream "failure"\n[redacted]',
    },
  ])("redacts $label before encoding structured email warnings", async ({ error, redacted }) => {
    resetInboundEmailStats();
    const env = makeEnv();
    env.stubs.set(MAILBOX_DIRECTORY_NAME, { fetch: async () => { throw new Error(error); } });
    const { message, rejectReason } = makeMessage(rfc822({ Subject: "x" }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await expect(handleInboundEmail(message, env)).rejects.toThrow("Mailbox directory lookup failed");
      expect(warn).toHaveBeenCalledOnce();
      const logged = JSON.parse(String(warn.mock.calls[0]?.[0])).msg as string;
      const event = "inbound_email_directory_lookup_failed ";
      expect(logged).toMatch(/^inbound_email_directory_lookup_failed /);
      expect(logged).not.toContain("abcdefgh");
      expect(JSON.parse(logged.slice(event.length))).toEqual({ to: REGISTERED, error: redacted });
      expect(rejectReason()).toBeUndefined();
      expect(inboundEmailStats()).toMatchObject({ stored: 0, directoryErrors: 1, unregisteredDrops: 0 });
      expect(env.r2.size).toBe(0);
    } finally {
      warn.mockRestore();
    }
  });

  it("keeps numeric warning metadata structured when an email directory lookup fails", async () => {
    const env = makeEnv();
    env.stubs.set(MAILBOX_DIRECTORY_NAME, { fetch: async () => new Response("unavailable", { status: 503 }) });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await expect(handleInboundEmail(makeMessage(rfc822({ Subject: "x" })).message, env)).rejects.toThrow("Mailbox directory lookup failed");
      expect(warn).toHaveBeenCalledOnce();
      const event = "inbound_email_directory_lookup_failed ";
      const logged = JSON.parse(String(warn.mock.calls[0]?.[0])).msg as string;
      expect(JSON.parse(logged.slice(event.length))).toEqual({ to: REGISTERED, status: 503 });
    } finally {
      warn.mockRestore();
    }
  });

  it("flags and stores unparseable mail with the raw subject, never crashing", async () => {
    resetInboundEmailStats();
    const env = makeEnv();
    await registerMailbox(env);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      // >256 nested multiparts exceed postal-mime's maxNestingDepth — a
      // deterministic parse failure.
      let raw = "Subject: raw subject kept\nFrom: a@example.com\nMIME-Version: 1.0\n";
      for (let i = 0; i < 300; i++) {
        raw += `Content-Type: multipart/mixed; boundary=b${i}\n\n--b${i}\n`;
      }
      const { message, rejectReason } = makeMessage(raw, {
        headers: { Subject: "raw subject kept", From: "a@example.com", "Message-ID": "<deep@x>" },
      });
      await handleInboundEmail(message, env);
      expect(rejectReason()).toBeUndefined();
      const [email] = await listEmails(env);
      expect(email?.subject).toBe("raw subject kept");
      expect(email?.body_text).toContain(PARSE_FAILED_FLAG);
      expect(inboundEmailStats().parseFailed).toBe(1);
      // The parse exception is logged — the flag + raw dump aren't the only trace.
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("inbound_email_parse_failed"));
      const rawObj = env.r2.get(`${email!.id}/raw-source`);
      expect(rawObj).toBeTruthy();
      expect(rawObj!.httpMetadata?.contentType).toBe("message/rfc822");
      // The dump is recorded in the manifest like a MIME part.
      const { attachments } = await getEmailDetail(env, email!.id);
      expect(attachments).toEqual([
        expect.objectContaining({
          part_id: "raw-source",
          mime_type: "message/rfc822",
          r2_key: `${email!.id}/raw-source`,
        }),
      ]);
    } finally {
      warn.mockRestore();
    }
  });

  it("flags and stores when the raw stream errors mid-read", async () => {
    const env = makeEnv();
    await registerMailbox(env);
    const badStream = new ReadableStream<Uint8Array>({
      start: (c) => {
        c.enqueue(new TextEncoder().encode("partial"));
        c.error(new Error("stream broke"));
      },
    });
    const { message, rejectReason } = makeMessage(badStream, { headers: { Subject: "still stored" } });
    await handleInboundEmail(message, env);
    expect(rejectReason()).toBeUndefined();
    const [email] = await listEmails(env);
    expect(email?.subject).toBe("still stored");
    expect(email?.body_text).toContain(PARSE_FAILED_FLAG);
  });
});

describe("handleInboundEmail task intake", () => {
  const intakeVars = {
    EMAIL_TASK_SENDERS: "alice@example.com",
    EMAIL_TASK_EMPLOYEES: JSON.stringify({ [REGISTERED]: "engineering" }),
  };
  const mail = (id: string) => rfc822(
    { From: "Alice <alice@example.com>", To: REGISTERED, Subject: "Fix the build", "Message-ID": id },
    "https://github.com/owner/repo is red",
  );
  const authHeaders = { "Authentication-Results": "mx.cloudflare.net; spf=pass; dkim=pass; dmarc=pass" };

  it("hands the first stored copy to the email task lane, never a redelivery", async () => {
    emailTaskIntake.mockClear();
    const env = makeEnv();
    Object.assign(env, intakeVars);
    await registerMailbox(env);
    await handleInboundEmail(makeMessage(mail("<task1@example.com>"), { from: "alice@example.com", headers: authHeaders }).message, env);
    await handleInboundEmail(makeMessage(mail("<task1@example.com>"), { from: "alice@example.com", headers: authHeaders }).message, env);
    expect(await listEmails(env)).toHaveLength(1);
    expect(emailTaskIntake).toHaveBeenCalledTimes(1);
    const [, input] = emailTaskIntake.mock.calls[0] as unknown as [Env, { rawBody: string; headers: Headers }];
    expect(JSON.parse(input.rawBody)).toMatchObject({
      v: 1,
      messageId: "<task1@example.com>",
      from: "alice@example.com",
      fromName: "Alice",
      to: REGISTERED,
      subject: "Fix the build",
      autoSubmitted: false,
    });
    expect(input.headers.get("authentication-results")).toContain("dmarc=pass");
  });

  it("leaves intake off when EMAIL_TASK_SENDERS is unset, and a failing lane never fails delivery", async () => {
    emailTaskIntake.mockClear();
    const env = makeEnv();
    await registerMailbox(env);
    await handleInboundEmail(makeMessage(mail("<task2@example.com>")).message, env);
    expect(emailTaskIntake).not.toHaveBeenCalled();

    Object.assign(env, intakeVars);
    emailTaskIntake.mockRejectedValueOnce(new Error("orchestrator down"));
    const { message, rejectReason } = makeMessage(mail("<task3@example.com>"), { from: "alice@example.com" });
    await handleInboundEmail(message, env);
    expect(rejectReason()).toBeUndefined();
    expect(emailTaskIntake).toHaveBeenCalledTimes(1);
    expect(await listEmails(env)).toHaveLength(2);
  });

  it("stores but does not queue mail with a different SMTP sender", async () => {
    emailTaskIntake.mockClear();
    const env = Object.assign(makeEnv(), intakeVars);
    await registerMailbox(env);
    await handleInboundEmail(makeMessage(mail("<task4@example.com>"), { from: "other@example.com", headers: authHeaders }).message, env);
    expect(await listEmails(env)).toHaveLength(1);
    expect(emailTaskIntake).not.toHaveBeenCalled();
  });
});

const FIXTURE_ATTACHMENT = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x7f, 0x80, 0xfe, 0xff]);

function fixtureMessage(from: string, to: string): string {
  const attachment = btoa(String.fromCharCode(...FIXTURE_ATTACHMENT));
  return [
    `From: ${from}`,
    `To: ${to}`,
    "Subject: Fixture report",
    "Message-ID: <fixture@example.com>",
    "MIME-Version: 1.0",
    "Content-Type: multipart/mixed; boundary=outer",
    "",
    "--outer",
    "Content-Type: multipart/alternative; boundary=inner",
    "",
    "--inner",
    "Content-Type: text/plain; charset=utf-8",
    "",
    "plain body line",
    "--inner",
    "Content-Type: text/html; charset=utf-8",
    "",
    "<p>html body line</p>",
    "--inner--",
    "--outer",
    'Content-Type: image/png; name="pixel.png"',
    'Content-Disposition: attachment; filename="pixel.png"',
    "Content-Transfer-Encoding: base64",
    "",
    attachment,
    "--outer--",
    "",
  ].join("\r\n");
}

describe("postal-mime fixture parsing as email-handler uses it", () => {
  it("parses alternative bodies, a binary attachment, a group recipient and a display-name sender", async () => {
    const raw = fixtureMessage('"Pal Example" <pal@example.com>', "Team: a@x.com, b@y.com;");
    const parsed = await PostalMime.parse(new Blob([raw]).stream());

    expect(parsed.subject).toBe("Fixture report");
    expect(parsed.messageId).toBe("<fixture@example.com>");
    expect(parsed.text?.trim()).toBe("plain body line");
    expect(parsed.html).toContain("<p>html body line</p>");

    expect(parsed.from).toEqual({ name: "Pal Example", address: "pal@example.com" });
    expect(parsed.to).toEqual([
      {
        name: "Team",
        group: [
          { name: "", address: "a@x.com" },
          { name: "", address: "b@y.com" },
        ],
      },
    ]);

    expect(parsed.attachments).toHaveLength(1);
    const [attachment] = parsed.attachments;
    expect(attachment?.filename).toBe("pixel.png");
    expect(attachment?.mimeType).toBe("image/png");
    expect(attachment?.disposition).toBe("attachment");
    expect(new Uint8Array(attachment?.content as ArrayBuffer)).toEqual(FIXTURE_ATTACHMENT);

    const fromHeaders = parsed.headers.filter((header) => header.key === "from");
    expect(fromHeaders).toHaveLength(1);
    expect(addressParser(fromHeaders[0]?.value ?? "")).toEqual([
      { name: "Pal Example", address: "pal@example.com" },
    ]);
    expect(addressParser("Team: a@x.com, b@y.com;")).toEqual([
      {
        name: "Team",
        group: [
          { name: "", address: "a@x.com" },
          { name: "", address: "b@y.com" },
        ],
      },
    ]);
  });

  it("stores the fixture through handleInboundEmail with exact attachment bytes", async () => {
    resetInboundEmailStats();
    const env = makeEnv();
    await registerMailbox(env);
    const { message, rejectReason } = makeMessage(
      fixtureMessage('"Pal Example" <pal@example.com>', `Team: ${REGISTERED}, b@y.com;`),
    );
    await handleInboundEmail(message, env);
    expect(rejectReason()).toBeUndefined();

    const [email] = await listEmails(env);
    expect(email).toMatchObject({ from_addr: "pal@example.com", to_addr: REGISTERED, subject: "Fixture report" });
    expect(email?.body_text?.trim()).toBe("plain body line");
    expect(email?.body_html).toContain("<p>html body line</p>");

    const stored = env.r2.get(`${email!.id}/part-0`);
    expect(stored?.content).toEqual(FIXTURE_ATTACHMENT);
    const { attachments } = await getEmailDetail(env, email!.id);
    expect(attachments).toEqual([
      {
        part_id: "part-0",
        filename: "pixel.png",
        mime_type: "image/png",
        size: FIXTURE_ATTACHMENT.byteLength,
        content_id: null,
        r2_key: `${email!.id}/part-0`,
      },
    ]);
  });

  it("takes the first group member as the stored sender when From is a group", async () => {
    resetInboundEmailStats();
    const env = makeEnv();
    await registerMailbox(env);
    await handleInboundEmail(makeMessage(fixtureMessage("Team: lead@x.com, b@y.com;", REGISTERED)).message, env);
    const [email] = await listEmails(env);
    expect(email?.from_addr).toBe("lead@x.com");
  });
});
