import { describe, expect, it } from "vitest";
import { describeEmailTaskIntake } from "../src/email-task-validation.js";
import type { Env } from "../src/env.js";

function env(overrides: Partial<Env> = {}): Env {
  return overrides as Env;
}

describe("describeEmailTaskIntake", () => {
  it("reports the optional lane as off without treating absence as malformed", () => {
    expect(describeEmailTaskIntake(env())).toMatchObject({
      configured: false,
      enabled: false,
      wellFormed: true,
      locallyReady: false,
      replyConfigured: false,
    });
  });

  it("counts a valid local configuration without exposing addresses or repositories", () => {
    const status = describeEmailTaskIntake(env({
      EMAIL_TASK_SENDERS: " Alice@Example.com , bob+ops@corp.example ",
      EMAIL_TASK_EMPLOYEES: JSON.stringify({ "dev@shiba.example": "engineering" }),
      EMAIL_TASK_REPOS: JSON.stringify({ "dev@shiba.example": "https://github.com/owner/repo" }),
      SEND_EMAIL: {} as never,
    }));

    expect(status).toMatchObject({
      configured: true,
      enabled: true,
      wellFormed: true,
      locallyReady: true,
      replyConfigured: true,
      senders: { configured: true, validEntries: 2, invalidEntries: 0 },
      employees: { configured: true, validMailboxes: 1, invalidEntries: 0 },
      repos: { configured: true, validMailboxes: 1, invalidEntries: 0 },
    });
    const serialized = JSON.stringify(status);
    for (const secretish of ["alice@example.com", "bob+ops@corp.example", "dev@shiba.example", "owner/repo"]) {
      expect(serialized).not.toContain(secretish);
    }
  });

  it("marks malformed JSON, unusable mailbox keys, bad senders, and bad repo values", () => {
    const status = describeEmailTaskIntake(env({
      EMAIL_TASK_SENDERS: "alice@example.com,not-an-address,",
      EMAIL_TASK_EMPLOYEES: JSON.stringify({
        "Dev@Shiba.Example": "uppercase key never matches",
        "dev@shiba.example": "",
      }),
      EMAIL_TASK_REPOS: JSON.stringify({ "dev@shiba.example": "https://evil.example/owner/repo" }),
    }));

    expect(status).toMatchObject({
      configured: true,
      enabled: false,
      wellFormed: false,
      locallyReady: false,
      senders: { validEntries: 1, invalidEntries: 2 },
      employees: { validMailboxes: 0, invalidEntries: 2 },
      repos: { validMailboxes: 0, invalidEntries: 1 },
    });

    const malformedJson = describeEmailTaskIntake(env({
      EMAIL_TASK_SENDERS: "alice@example.com",
      EMAIL_TASK_EMPLOYEES: "{not json",
    }));
    expect(malformedJson.employees).toEqual({ configured: true, validMailboxes: 0, invalidEntries: 1 });
    expect(malformedJson.enabled).toBe(false);
  });

  it("does not count repository defaults for mailboxes that cannot receive tasks", () => {
    const status = describeEmailTaskIntake(env({
      EMAIL_TASK_SENDERS: "alice@example.com",
      EMAIL_TASK_EMPLOYEES: JSON.stringify({ "mapped@shiba.example": "engineering" }),
      EMAIL_TASK_REPOS: JSON.stringify({
        "unmapped@shiba.example": "https://github.com/owner/repo",
        "mapped@shiba.example": "https://github.com/owner/repo",
      }),
    }));

    expect(status.repos).toEqual({ configured: true, validMailboxes: 1, invalidEntries: 1 });
    expect(status.wellFormed).toBe(false);
    expect(status.locallyReady).toBe(false);
  });

});
