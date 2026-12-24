import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { workspaceTargetToExecutionTarget } from "@shiba/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleCustomAgents } from "../src/custom-agents-routes.js";
import { createCustomAgent } from "../src/custom-agents-store.js";
import {
  deleteEmployeeFiles, type EmployeeFile, type EmployeeFileChanges, type EmployeeFilesRef, keepsEmployeeFiles, listEmployeeFiles, listSavedFiles, loadEmployeeFiles, saveEmployeeFiles,
} from "../src/employee-files.js";
import type { Env } from "../src/env.js";
import { tokenizeCommand } from "../src/exec-allowlist.js";
import { OpenCodeHarness } from "../src/harness/opencode.js";
import type { CodingTaskInput } from "../src/opencode-input.js";
import { SandboxRuntimeAdapter, type SandboxOps } from "../src/runtime.js";
import { customAgentD1 } from "./fixtures/custom-agent-d1.js";

const { who } = vi.hoisted(() => ({ who: { user: "ana@example.test" as string | null } }));
vi.mock("../src/request-auth.js", async (original) => ({
  ...await original<typeof import("../src/request-auth.js")>(),
  isAuthorizedRequest: vi.fn(async () => who.user !== null),
  resolveUserId: vi.fn(async () => who.user),
  resolveRequestIdentity: vi.fn(async () => ({ userId: who.user, authorized: who.user !== null })),
}));

const directories: string[] = [];
beforeEach(() => { who.user = "ana@example.test"; });
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }); });

const text = (path: string, content: string): EmployeeFile => ({ path, content, encoding: "utf8" });

/** The real migrations in SQLite, and an in-memory bucket that keeps real bytes. */
async function setup() {
  const { database, sqlite: db } = customAgentD1();
  const objects = new Map<string, Uint8Array<ArrayBuffer>>();
  const bucket = {
    put: async (key: string, bytes: Uint8Array<ArrayBuffer>) => { objects.set(key, bytes.slice()); return { key }; },
    get: async (key: string) => { const bytes = objects.get(key); return bytes ? { arrayBuffer: async () => bytes.slice().buffer } : null; },
    delete: async (keys: string | string[]) => { for (const key of [keys].flat()) objects.delete(key); },
  };
  const env = { AGENT_AUDIT: database, ARTIFACTS: bucket } as unknown as Env;
  const agent = await createCustomAgent(env, "self-hosted", "nova", { name: "Nova", instructions: "Help." } as never);
  const ref: EmployeeFilesRef = { orgId: "self-hosted", employeeId: agent.id, ownerId: "ana@example.test" };
  return { db, env, objects, bucket, ref };
}

describe("saved files of an employee", () => {
  it("keeps files between tasks and leaves one stored object", async () => {
    const { env, ref, objects } = await setup();
    expect(await loadEmployeeFiles(env, ref)).toEqual([]);
    await saveEmployeeFiles(env, ref, { files: [text("notes.md", "one"), { path: "img/a.bin", content: "AP8K", encoding: "base64" }], removed: [] }, "run-1");
    await saveEmployeeFiles(env, ref, { files: [text("notes.md", "two")], removed: ["img/a.bin"] }, "run-2");
    expect(await loadEmployeeFiles(env, ref)).toEqual([text("notes.md", "two")]);
    expect(objects.size).toBe(1);
  });

  it("never gives one person's files to another person", async () => {
    const { env, ref } = await setup();
    await saveEmployeeFiles(env, ref, { files: [text("private.md", "salary")], removed: [] }, "run-1");
    expect(await loadEmployeeFiles(env, { ...ref, ownerId: "ben@example.test" })).toEqual([]);
  });

  it("lists the newest sets of one person, up to a limit of employees and bytes", async () => {
    const { db, env, ref } = await setup();
    for (let index = 0; index <= 20; index++) {
      const agent = await createCustomAgent(env, "self-hosted", `agent-${index}`, { name: `Agent ${index}`, instructions: "Help." } as never);
      await saveEmployeeFiles(env, { ...ref, employeeId: agent.id }, { files: [text(`${index}.md`, "x")], removed: [] }, "run-1");
      db.prepare("UPDATE employee_workspaces SET updated_at=? WHERE employee_id=?").run(index, agent.id);
    }
    const all = await listSavedFiles(env, ref.orgId, ref.ownerId);
    expect(all.employees.map((employee) => employee.files[0]?.path)).toEqual(Array.from({ length: 20 }, (_, index) => `${20 - index}.md`));
    expect(all.incomplete).toBe(true);
    db.exec("UPDATE employee_workspaces SET bytes=20000000 WHERE updated_at IN (18, 19)");
    expect((await listSavedFiles(env, ref.orgId, ref.ownerId)).employees.map((employee) => employee.updatedAt)).toEqual([20, 19]);
    expect(await listSavedFiles(env, ref.orgId, "ben@example.test")).toEqual({ employees: [], incomplete: false });
  });

  it("keeps the work of two tasks that save at the same time", async () => {
    const { env, ref, objects } = await setup();
    await saveEmployeeFiles(env, ref, { files: [text("base.md", "base")], removed: [] }, "run-0");
    await Promise.all([
      saveEmployeeFiles(env, ref, { files: [text("a.md", "a")], removed: [] }, "run-a"),
      saveEmployeeFiles(env, ref, { files: [text("b.md", "b")], removed: ["base.md"] }, "run-b"),
    ]);
    expect((await loadEmployeeFiles(env, ref))?.map((file) => file.path)).toEqual(["a.md", "b.md"]);
    expect(objects.size).toBe(1);
  });

  it("lets the newer one win when a file and a folder have the same name", async () => {
    const { env, ref } = await setup();
    await saveEmployeeFiles(env, ref, { files: [text("report", "file")], removed: [] }, "run-1");
    await saveEmployeeFiles(env, ref, { files: [text("report/march.md", "folder")], removed: [] }, "run-2");
    expect((await loadEmployeeFiles(env, ref))?.map((file) => file.path)).toEqual(["report/march.md"]);
  });

  it("refuses a save over the limits and keeps the earlier files", async () => {
    const { env, ref, objects } = await setup();
    await saveEmployeeFiles(env, ref, { files: [text("keep.md", "keep")], removed: [] }, "run-1");
    const many = Array.from({ length: 64 }, (_, index) => text(`f${index}.md`, "x"));
    await expect(saveEmployeeFiles(env, ref, { files: many, removed: [] }, "run-2")).rejects.toThrow("at most 64 files");
    const large = Array.from({ length: 9 }, (_, index) => text(`l${index}.md`, "x".repeat(1_000_000)));
    await expect(saveEmployeeFiles(env, ref, { files: large, removed: [] }, "run-3")).rejects.toThrow("at most 8 MB");
    expect(await loadEmployeeFiles(env, ref)).toEqual([text("keep.md", "keep")]);
    expect(objects.size).toBe(1);
  });

  it.each([["no files yet", 0], ["saved files", 1]])("does not save for a deleted employee with %s", async (_name, sets) => {
    const { db, env, ref, objects } = await setup();
    if (sets) await saveEmployeeFiles(env, ref, { files: [text("a.md", "old")], removed: [] }, "run-1");
    db.prepare("UPDATE org_custom_agents SET deleted_at = 1 WHERE id = ?").run(ref.employeeId);
    await expect(saveEmployeeFiles(env, ref, { files: [text("a.md", "new")], removed: [] }, "run-2")).rejects.toThrow("deleted");
    expect(objects.size).toBe(sets);
  });

  it("changes nothing when the task is cancelled during the save", async () => {
    const { env, ref, objects, bucket } = await setup();
    await saveEmployeeFiles(env, ref, { files: [text("a.md", "old")], removed: [] }, "run-1");
    const cancel = new AbortController();
    const { put } = bucket;
    bucket.put = async (key, bytes) => { const stored = await put(key, bytes); cancel.abort(); return stored; };
    await expect(saveEmployeeFiles(env, ref, { files: [text("a.md", "new")], removed: [] }, "run-2", cancel.signal)).rejects.toThrow();
    expect(await loadEmployeeFiles(env, ref)).toEqual([text("a.md", "old")]);
    expect(objects.size).toBe(1);
  });

  it("still lists the files when a person removes all of them and the storage fails", async () => {
    const { env, ref, objects, bucket } = await setup();
    await saveEmployeeFiles(env, ref, { files: [text("a.md", "a")], removed: [] }, "run-1");
    await saveEmployeeFiles(env, { ...ref, ownerId: "ben@example.test" }, { files: [text("b.md", "b")], removed: [] }, "run-2");
    const working = bucket.delete;
    bucket.delete = async () => { throw new Error("R2 is down"); };
    await expect(deleteEmployeeFiles(env, ref)).rejects.toThrow("could not be deleted");
    expect(await loadEmployeeFiles(env, ref)).toEqual([text("a.md", "a")]);
    bucket.delete = working;
    await deleteEmployeeFiles(env, ref);
    expect(await loadEmployeeFiles(env, ref)).toEqual([]);
    expect(objects.size).toBe(1);
  });

  it.each([["the row can be read again", true], ["the row cannot be read either", false]])("keeps the files when the reply to a save is lost and %s", async (_name, readable) => {
    const { env, ref, objects } = await setup();
    await saveEmployeeFiles(env, ref, { files: [text("a.md", "old")], removed: [] }, "run-1");
    const db = env.AGENT_AUDIT;
    let lost = false;
    const flaky = { prepare: (sql: string) => {
      const statement = db.prepare(sql);
      if (lost && !readable) throw new Error("D1 is down");
      return sql.startsWith("UPDATE") ? { bind: (...values: unknown[]) => ({ run: async () => { await statement.bind(...values).run(); lost = true; throw new Error("reply lost"); } }) } : statement;
    } };
    const save = saveEmployeeFiles({ ...env, AGENT_AUDIT: flaky } as unknown as Env, ref, { files: [text("a.md", "new")], removed: [] }, "run-2");
    if (readable) await save;
    else await expect(save).rejects.toThrow("reply lost");
    expect(await loadEmployeeFiles(env, ref)).toEqual([text("a.md", "new")]);
    // Without a clear answer, both objects stay.
    expect(objects.size).toBe(readable ? 1 : 2);
  });

  it("works without the database step, but says that it cannot save", async () => {
    const { db, env, ref } = await setup();
    db.exec("DROP TABLE employee_workspaces");
    expect(await loadEmployeeFiles(env, ref)).toBeUndefined();
    expect(await listEmployeeFiles(env, ref)).toEqual({ files: [], updatedAt: null });
    await expect(saveEmployeeFiles(env, ref, { files: [text("a.md", "a")], removed: [] }, "run-1")).rejects.toThrow("database step");
  });

  it("refuses stored bytes that changed", async () => {
    const { env, ref, objects } = await setup();
    await saveEmployeeFiles(env, ref, { files: [text("a.md", "a")], removed: [] }, "run-1");
    for (const key of objects.keys()) objects.set(key, new TextEncoder().encode('{"files":[]}'));
    await expect(loadEmployeeFiles(env, ref)).rejects.toThrow("damaged");
  });
});

describe("which tasks keep files", () => {
  const run = { customAgentId: "cag-1", orgId: "self-hosted", executionTarget: workspaceTargetToExecutionTarget({ type: "ephemeral", workspaceId: "w" }) };
  it.each([
    ["a private cloud task", {}, true],
    ["a task without an employee", { customAgentId: undefined }, false],
    ["a repository task", { executionTarget: { kind: "repository" as const, repoUrl: "https://github.com/o/r", baseBranch: "main" } }, false],
    ["a task on a paired computer", { runtime: "local" }, false],
    ["a shared room task", { collaborationHandoffId: "handoff-1" }, false],
    ["a team task", { orgId: "team:t1" }, false],
  ])("%s", (_name, change, expected) => {
    expect(keepsEmployeeFiles({ ...run, ...change })).toBe(expected);
  });
});

/** Runs the real adapter and real Git in a temporary folder. */
async function runTask(options: { kept?: EmployeeFile[]; ephemeral?: boolean; textOnlySandbox?: boolean; work: (folder: string, root: string) => void; load?: () => Promise<EmployeeFile[] | undefined> }) {
  const root = mkdtempSync(join(tmpdir(), "shiba-employee-files-"));
  directories.push(root);
  const mapped = (path: string) => (path.startsWith("/workspace") ? root + path.slice("/workspace".length) : path);
  let task = "";
  class TestHarness extends OpenCodeHarness {
    override buildArgv(input: CodingTaskInput) { task = input.task; return ["test-harness"]; }
  }
  const sandboxId = "employee-task";
  const workdir = options.ephemeral === false ? join(root, sandboxId) : root;
  const write = (path: string, content: string | Uint8Array) => { mkdirSync(dirname(mapped(path)), { recursive: true }); writeFileSync(mapped(path), content); };
  const worked = vi.fn(() => options.work(join(workdir, "employee-files"), workdir));
  const ops: SandboxOps = {
    pinEgress: async () => {},
    gitCheckout: async () => { throw new Error("No repository in this test."); },
    writeFile: async (path, content) => write(path, content),
    ...(options.textOnlySandbox ? {} : {
      writeFileStream: async (path: string, body: ReadableStream<Uint8Array>) => write(path, new Uint8Array(await new Response(body).arrayBuffer())),
    }),
    readFile: async () => { throw new Error("Capture must read immutable Git blobs."); },
    async exec(command, opts) {
      const argv = tokenizeCommand(command)!;
      if (argv[0] === "test-harness") { worked(); return { stdout: "done\n", stderr: "", exitCode: 0 }; }
      const stdout = execFileSync(argv[0]!, argv.slice(1).map(mapped), {
        cwd: opts?.cwd ? mapped(opts.cwd) : root, env: { ...process.env, ...opts?.env }, maxBuffer: 4_000_000, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
      });
      return { stdout, stderr: "", exitCode: 0 };
    },
  };
  const input: CodingTaskInput = {
    repoUrl: "", baseBranch: "main", task: "Update the report", publishPullRequest: false, sandboxId, codingModel: "google/gemini-3.5-flash-lite",
    executionTarget: options.ephemeral === false
      ? { kind: "artifact-workspace", workspaceName: "w", expectedDeliverables: ["report.md"] }
      : workspaceTargetToExecutionTarget({ type: "ephemeral", workspaceId: "w" }),
    expectedDeliverables: options.ephemeral === false ? ["report.md"] : [], employeeFiles: true,
  };
  let changes: EmployeeFileChanges | undefined;
  const result = await new SandboxRuntimeAdapter(new TestHarness()).runCodingTask(ops, input, () => {}, {
    loadEmployeeFiles: options.load ?? (async () => options.kept ?? []),
    onEmployeeFiles: (next) => { changes = next; },
  });
  return { result, changes, worked, task: () => task, workdir };
}

describe("saved files in a task", () => {
  const kept = [text("notes.md", "old"), text("same.md", "same"), text("old/gone.md", "bye"), { path: "logo.bin", content: "AP8K", encoding: "base64" as const }];

  it("gives the employee its files and reports only what the task changed", async () => {
    let seen: unknown;
    const { result, changes, task } = await runTask({
      kept,
      work: (folder) => {
        seen = [readFileSync(join(folder, "notes.md"), "utf8"), [...readFileSync(join(folder, "logo.bin"))]];
        writeFileSync(join(folder, "notes.md"), "new");
        writeFileSync(join(folder, "data.bin"), Uint8Array.of(1, 0, 2));
        rmSync(join(folder, "old/gone.md"));
      },
    });
    expect(result.status).toBe("completed");
    expect(seen).toEqual(["old", [0, 255, 10]]);
    expect(changes).toEqual({ files: [{ path: "data.bin", content: "AQAC", encoding: "base64" }, text("notes.md", "new")], removed: ["old/gone.md"], skipped: [] });
    expect(result.files).toEqual([]);
    expect(task()).toContain("employee-files/");
  }, 60_000);

  it("keeps the files out of the task's own result", async () => {
    const { result, changes } = await runTask({
      kept, ephemeral: false,
      work: (folder, root) => { writeFileSync(join(folder, "large.txt"), "x".repeat(200_000)); writeFileSync(join(root, "report.md"), "# Report"); },
    });
    expect(result).toMatchObject({ status: "completed", changedFiles: ["report.md"] });
    expect(result.diff).not.toContain("employee-files");
    expect(changes?.files.map((file) => file.path)).toEqual(["large.txt"]);
  }, 60_000);

  it("does not report a saved file as removed when the task hides it from Git", async () => {
    const { changes } = await runTask({
      kept: [text("notes.csv", "old"), text("gone.csv", "bye"), text("data/sales.csv", "1")],
      work: (folder) => {
        writeFileSync(join(folder, ".gitignore"), "*.csv\n");
        writeFileSync(join(folder, "notes.csv"), "new");
        rmSync(join(folder, "gone.csv"));
        const git = (...argv: string[]) => execFileSync("git", ["-C", join(folder, "data"), "-c", "user.name=t", "-c", "user.email=t@t.test", ...argv]);
        git("init", "-q");
        git("add", "-f", ".");
        git("commit", "-qm", "nested");
      },
    });
    expect(changes).toEqual({ files: [text("notes.csv", "new")], removed: ["gone.csv"], skipped: [".gitignore"] });
  }, 60_000);

  it.each(["*.csv\n", "employee-files/\n"])("keeps unchanged files when the workspace ignores %j", async (ignore) => {
    const { changes } = await runTask({ kept: [text("notes.csv", "old"), text("data/sales.csv", "1")], work: (_folder, root) => writeFileSync(join(root, ".gitignore"), ignore) });
    expect(changes).toEqual({ files: [], removed: [], skipped: [] });
  }, 60_000);

  it("keeps the saved copy when a task gives the file a name that cannot be kept", async () => {
    const { changes } = await runTask({ kept: [text("notes.md", "n"), text("gone.md", "bye")], work: (folder) => {
      renameSync(join(folder, "notes.md"), join(folder, "Preis (März).md"));
      rmSync(join(folder, "gone.md"));
    } });
    expect(changes).toEqual({ files: [], removed: ["gone.md"], skipped: ["Preis (März).md"] });
  }, 60_000);

  it("names a file that it cannot keep, and still finishes", async () => {
    const { result, changes } = await runTask({
      work: (folder) => {
        symlinkSync("/etc/hosts", join(folder, "link"));
        writeFileSync(join(folder, ".hidden"), "x");
        writeFileSync(join(folder, "big.txt"), "x".repeat(1_048_577));
        writeFileSync(join(folder, "ok.md"), "ok");
      },
    });
    expect(result.status).toBe("completed");
    expect(changes).toEqual({ files: [text("ok.md", "ok")], removed: [], skipped: [".hidden", "big.txt", "link"] });
  }, 60_000);

  it.each([true, false])("reports no changes when the folder became a link, so nothing is removed (ephemeral=%s)", async (ephemeral) => {
    const { result, changes } = await runTask({ kept, ephemeral, work: (folder, root) => {
      rmSync(folder, { recursive: true });
      symlinkSync("/etc", folder);
      writeFileSync(join(root, "report.md"), "# Report");
    } });
    expect(result.status).toBe("completed");
    expect(changes).toBeUndefined();
  }, 60_000);

  it("does not start the work when the files cannot be loaded", async () => {
    const { result, worked } = await runTask({ load: async () => { throw new Error("storage is down"); }, work: () => {} });
    expect(result).toMatchObject({ status: "error", summary: expect.stringContaining("could not be loaded") });
    expect(worked).not.toHaveBeenCalled();
  }, 60_000);

  it.each([
    ["the database step is missing", { load: async () => undefined }],
    ["the sandbox cannot take binary files", { kept, textOnlySandbox: true }],
  ])("makes no folder when %s", async (_name, options) => {
    const { result, workdir } = await runTask({ ...options, work: () => {} });
    expect(result.status).toBe("completed");
    expect(existsSync(join(workdir, "employee-files"))).toBe(false);
  }, 60_000);
});

describe("saved files routes", () => {
  const call = (env: Env, id: string, init: { method?: string; path?: string; headers?: Record<string, string> } = {}) =>
    handleCustomAgents(new Request(`https://x/api/custom-agents/${id}/files${init.path ? `?path=${encodeURIComponent(init.path)}` : ""}`, {
      method: init.method ?? "GET", headers: { origin: "https://x", "sec-fetch-site": "same-origin", ...init.headers },
    }), env) as Promise<Response>;

  it("lists, downloads and removes only the signed-in person's files", async () => {
    const { env, ref, objects } = await setup();
    await saveEmployeeFiles(env, ref, { files: [text("a/page.html", "<script>1</script>"), text("b.md", "b")], removed: [] }, "run-1");
    expect((await (await call(env, ref.employeeId)).json() as { files: unknown }).files).toEqual([{ path: "a/page.html", bytes: 18 }, { path: "b.md", bytes: 1 }]);
    const download = await call(env, ref.employeeId, { path: "a/page.html" });
    expect(download.headers.get("content-disposition")).toBe('attachment; filename="page.html"');
    expect(download.headers.get("content-type")).toBe("application/octet-stream");
    expect(await download.text()).toBe("<script>1</script>");

    who.user = "ben@example.test";
    expect((await call(env, ref.employeeId, { path: "b.md" })).status).toBe(404);
    await call(env, ref.employeeId, { method: "DELETE" });
    who.user = "ana@example.test";
    expect((await call(env, ref.employeeId, { method: "DELETE", path: "b.md" })).status).toBe(200);
    expect((await loadEmployeeFiles(env, ref))?.map((file) => file.path)).toEqual(["a/page.html"]);
    expect((await call(env, ref.employeeId, { method: "DELETE" })).status).toBe(200);
    expect(objects.size).toBe(0);
  });

  it("refuses another site and an unknown employee", async () => {
    const { env, ref } = await setup();
    expect((await call(env, ref.employeeId, { method: "DELETE", headers: { origin: "https://evil.test", "sec-fetch-site": "cross-site" } })).status).toBe(403);
    expect((await call(env, "cag-unknown")).status).toBe(404);
  });

  it("removes every person's files with the employee, and can try again after a failure", async () => {
    const { env, ref, objects, bucket } = await setup();
    await saveEmployeeFiles(env, ref, { files: [text("a.md", "a")], removed: [] }, "run-1");
    await saveEmployeeFiles(env, { ...ref, ownerId: "ben@example.test" }, { files: [text("b.md", "b")], removed: [] }, "run-2");
    const remove = () => handleCustomAgents(new Request(`https://x/api/custom-agents/${ref.employeeId}`, {
      method: "DELETE", headers: { origin: "https://x", "sec-fetch-site": "same-origin" },
    }), env);
    const working = bucket.delete;
    bucket.delete = async () => { throw new Error("R2 is down"); };
    expect((await remove())?.status).toBe(503);
    expect(await loadEmployeeFiles(env, ref)).toEqual([text("a.md", "a")]);
    bucket.delete = working;
    expect((await remove())?.status).toBe(200);
    expect(objects.size).toBe(0);
  });
});
